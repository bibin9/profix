import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, seesStockCost, notFound, badRequest, conflict, changedSince, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { startMR } from './procurement.js'

/* Estimates and BOQ (Projects > Estimates). A draft is saved whole (its BOQ lines and its overheads, contingency and
   markup) while it is a draft; then it is submitted, approved (Finance or the owner; under the minimum margin only the
   owner), sent, won or lost; a revision copies it as the next rev and keeps the old one as superseded. On award the
   estimate records the customer's PO and dates, becomes a fixed price project (contract value = selling price, cost budget
   = cost, one task per BOQ section) and raises a material request for the stock items that are short.
   The build-up is the same as the screen's (src/lib/estimate.ts). */
export const CREW_RATES: Record<string, number> = { Electrician: 28, Plumber: 26, 'HVAC technician': 30, Fitter: 27, Carpenter: 25, Welder: 32, Painter: 20, Helper: 15 }
export const MIN_MARGIN = 15
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const nonNeg = z.number().min(0, 'Rates and hours cannot be negative.').max(1e9)
const Line = z.object({
  id: z.string().min(1).max(60), section: z.string().trim().min(1).max(80), description: z.string().trim().min(1, 'Describe the BOQ item.').max(300), unit: z.string().trim().min(1).max(20),
  qty: z.number().gt(0, 'Enter the quantity.').max(1e9), sku: z.string().max(60).optional(), matPer: nonNeg, matRate: nonNeg, wastage: nonNeg, labourHrs: nonNeg, crew: z.string().max(40), equipHrs: nonNeg, equipRate: nonNeg,
  bids: z.array(z.object({ supplierId: z.string().min(1), rate: z.number().gt(0, 'Enter the subcontractor\'s rate.') })).max(20).optional(), subcontract: z.string().optional(),
})
type BoqLine = z.infer<typeof Line>
const Terms = z.object({ overheadPct: z.number().min(0).max(200), contingencyPct: z.number().min(0).max(200), markupPct: z.number().min(0).max(200), supply: z.enum(['turnkey', 'foc']), validDays: z.number().int().min(1).max(365) })

function lineCost(l: BoqLine, supply: 'turnkey' | 'foc') {
  const material = supply === 'foc' ? 0 : l.qty * l.matPer * l.matRate * (1 + l.wastage / 100)
  const self = material + l.qty * l.labourHrs * (CREW_RATES[l.crew] ?? 20) + l.qty * l.equipHrs * l.equipRate
  const bid = l.subcontract ? l.bids?.find(b => b.supplierId === l.subcontract) : undefined
  return round2(bid ? l.qty * bid.rate : self)
}
export function totals(e: { lines: BoqLine[]; supply: 'turnkey' | 'foc'; overheadPct: number; contingencyPct: number; markupPct: number }) {
  const direct = round2(e.lines.reduce((s, l) => s + lineCost(l, e.supply), 0))
  const overhead = round2(direct * e.overheadPct / 100)
  const contingency = round2((direct + overhead) * e.contingencyPct / 100)
  const cost = round2(direct + overhead + contingency)
  const sell = round2(cost * (1 + e.markupPct / 100))
  return { cost, sell, marginPct: sell ? round2((sell - cost) / sell * 100) : 0 }
}

interface Row { id: string; no: string; rev: number; parentId: string | null; date: string; branchId: string; customerId: string; title: string; trade: string; site: string; supply: 'turnkey' | 'foc'
  overheadPct: number; contingencyPct: number; markupPct: number; validDays: number; lines: BoqLine[]; status: string; approvedBy: string | null; notes: string | null; lostReason: string | null
  customerPo: string | null; start: string | null; end: string | null; mrId: string | null; mrNo: string | null; projectId: string | null; projectNo: string | null; createdBy: string | null; version: number }
async function read(tx: Tx, companyId: string, id?: string) {
  return (await tx.query<Row>(
    `SELECT e.id, e.doc_no AS no, e.rev, e.parent_id AS "parentId", to_char(e.doc_date,'YYYY-MM-DD') AS date, e.branch_id AS "branchId", e.customer_id AS "customerId", e.title, e.trade, e.site, e.supply,
            e.overhead_pct::float AS "overheadPct", e.contingency_pct::float AS "contingencyPct", e.markup_pct::float AS "markupPct", e.valid_days AS "validDays", e.lines, e.status, e.approved_by AS "approvedBy",
            e.notes, e.lost_reason AS "lostReason", e.customer_po AS "customerPo", to_char(e.start_date,'YYYY-MM-DD') AS start, to_char(e.end_date,'YYYY-MM-DD') AS "end", e.mr_id AS "mrId", m.doc_no AS "mrNo", e.project_id AS "projectId", pr.doc_no AS "projectNo",
            e.created_by AS "createdBy", e.version
       FROM estimate e LEFT JOIN material_request m ON m.company_id=e.company_id AND m.id=e.mr_id LEFT JOIN project pr ON pr.company_id=e.company_id AND pr.id=e.project_id
      WHERE e.company_id=$1 AND ($2::text IS NULL OR e.id=$2) ORDER BY e.doc_date, e.doc_no, e.rev`, [companyId, id ?? null])).rows
}
async function checkLines(tx: Tx, companyId: string, lines: BoqLine[]) {
  const skus = [...new Set(lines.map(l => l.sku).filter((s): s is string => !!s))]
  if (skus.length) {
    const have = new Set((await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND sku = ANY($2)', [companyId, skus])).rows.map(r => r.sku))
    const miss = skus.find(s => !have.has(s)); if (miss) throw badRequest(`Unknown item ${miss}.`)
  }
  const sups = [...new Set(lines.flatMap(l => (l.bids ?? []).map(b => b.supplierId)))]
  if (sups.length) {
    const have = new Set((await tx.query<{ id: string }>(`SELECT id FROM party WHERE company_id=$1 AND kind='supplier' AND id = ANY($2)`, [companyId, sups])).rows.map(r => r.id))
    if (sups.some(s => !have.has(s))) throw badRequest('Choose the subcontractor.')
  }
  for (const l of lines) if (l.subcontract && !l.bids?.some(b => b.supplierId === l.subcontract)) throw badRequest('That subcontractor has not bid on this line.')
}

/** A role that is not sent stock cost cannot send a rate it was never shown, so a stock item left without one is priced
    from the item list here. Otherwise the job would be quoted with its material free. */
async function fillCosts(tx: Tx, companyId: string, lines: BoqLine[]) {
  const open = lines.filter(l => l.sku && !l.matRate)
  if (!open.length) return
  const cost = new Map((await tx.query<{ sku: string; cost: number }>('SELECT sku, std_cost::float AS cost FROM item WHERE company_id=$1 AND sku = ANY($2)', [companyId, open.map(l => l.sku)])).rows.map(r => [r.sku, r.cost]))
  for (const l of open) l.matRate = cost.get(l.sku!) ?? 0
}

/** What this user may decide on an estimate now, as the approve step below checks it (My Tasks). */
export const estimateActions = (p: Principal, e: { status: string; branchId: string; marginPct: number }) =>
  e.status === 'Submitted' && can(p, 'projects', 'post') && canBranch(p, e.branchId) && (e.marginPct >= MIN_MARGIN || p.roleId === 'owner') ? ['approve'] : []

export async function estimateRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/estimates', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'view')
    return withCompany(db, p.companyId, async tx => (await read(tx, p.companyId)).filter(e => canBranch(p, e.branchId)))
  })

  app.post('/estimates', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const b = z.object({ customerId: z.string().min(1, 'Choose the customer.'), title: z.string().trim().min(1, 'Name the job.').max(200), trade: z.enum(['mep', 'fitout', 'fabrication']), site: z.string().trim().max(200).default(''),
      supply: z.enum(['turnkey', 'foc']).default('turnkey'), branchId: z.string().optional() }).parse(req.body)
    const branchId = b.branchId || (p.branches === 'all' ? undefined : p.branches[0])
    return withCompany(db, p.companyId, async tx => {
      const br = branchId ?? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY id LIMIT 1', [p.companyId])).rows[0]?.id
      if (!br) throw badRequest('Choose the branch.')
      requireBranch(p, br)
      if (!(await tx.query(`SELECT 1 FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])).rowCount) throw badRequest('Choose the customer.')
      const id = randomUUID(), date = today()
      const no = await nextDocNo(tx, p.companyId, 'EST', date)
      await tx.query(`INSERT INTO estimate (company_id, id, doc_no, doc_date, branch_id, customer_id, title, trade, site, supply, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, no, date, br, b.customerId, b.title, b.trade, b.site, b.supply, p.userId])
      await audit(tx, p, 'create', 'estimate', id, null, { docNo: no, title: b.title }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  /** Save a draft whole: its BOQ and terms. The version guards against two people saving over each other. */
  app.put('/estimates/:id', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = Terms.extend({ lines: z.array(Line).max(500), version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = (await read(tx, p.companyId, id))[0]
      if (!e) throw notFound('Estimate')
      requireBranch(p, e.branchId)
      if (e.status !== 'Draft') throw conflict(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}. Make a revision to change it.`)
      await checkLines(tx, p.companyId, b.lines)
      if (!seesStockCost(p)) await fillCosts(tx, p.companyId, b.lines)
      const r = await tx.query(`UPDATE estimate SET lines=$3, overhead_pct=$4, contingency_pct=$5, markup_pct=$6, supply=$7, valid_days=$8, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$9 AND status='Draft'`,
        [p.companyId, id, JSON.stringify(b.lines), b.overheadPct, b.contingencyPct, b.markupPct, b.supply, b.validDays, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this estimate. Reload and try again.')
      return (await read(tx, p.companyId, id))[0]
    })
  })

  /** Correct what a draft is for: its customer, job, site, and its trade until a BOQ line is under the trade's sections. */
  app.put('/estimates/:id/details', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = z.object({ customerId: z.string().min(1, 'Choose the customer.'), title: z.string().trim().min(1, 'Name the job.').max(200), trade: z.enum(['mep', 'fitout', 'fabrication']), site: z.string().trim().max(200).default(''), version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = (await read(tx, p.companyId, id))[0]
      if (!e) throw notFound('Estimate')
      requireBranch(p, e.branchId)
      if (e.status !== 'Draft') throw conflict(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}. Make a revision to change it.`)
      if (b.trade !== e.trade && e.lines.length) throw conflict(`The trade of ${e.no} can no longer change: its BOQ lines are under that trade's sections.`)
      if (b.customerId !== e.customerId && !(await tx.query(`SELECT 1 FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])).rowCount) throw badRequest('Choose the customer.')
      const next = { customerId: b.customerId, title: b.title, trade: b.trade, site: b.site }
      const r = await tx.query(`UPDATE estimate SET customer_id=$3, title=$4, trade=$5, site=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$7 AND status='Draft'`, [p.companyId, id, next.customerId, next.title, next.trade, next.site, b.version])
      if (!r.rowCount) throw changedSince(e.no)
      await audit(tx, p, 'update', 'estimate', id, { customerId: e.customerId, title: e.title, trade: e.trade, site: e.site }, next, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  const step = (perm: 'create' | 'post', fn: (tx: Tx, p: Principal, e: Row, body: unknown) => Promise<{ from: string[]; set: Record<string, unknown>; what: string; ret?: string }>) =>
    async (req: FastifyRequest) => {
      const p = me(req)
      requirePerm(p, 'projects', perm)
      const { id } = req.params as { id: string }
      return withCompany(db, p.companyId, async tx => {
        const e = (await read(tx, p.companyId, id))[0]
        if (!e) throw notFound('Estimate')
        requireBranch(p, e.branchId)
        const s = await fn(tx, p, e, req.body ?? {})
        const cols = Object.keys(s.set)
        const r = await tx.query(`UPDATE estimate SET ${cols.map((c, i) => `${c}=$${i + 3}`).join(', ')}, version=version+1 WHERE company_id=$1 AND id=$2 AND status = ANY($${cols.length + 3})`, [p.companyId, id, ...Object.values(s.set), s.from])
        if (!r.rowCount) throw conflict(`${e.no} has moved on. Reload and try again.`)
        await audit(tx, p, s.what, 'estimate', id, { status: e.status }, s.set, req.ip)
        return (await read(tx, p.companyId, s.ret ?? id))[0]
      })
    }

  app.post('/estimates/:id/submit', step('create', async (_tx, _p, e) => {
    if (e.status !== 'Draft') throw conflict(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}.`)
    if (!e.lines.length) throw badRequest('Add the BOQ first.')
    const t = totals(e)
    return { from: ['Draft'], set: { status: 'Submitted', sell: t.sell, cost: t.cost, margin_pct: t.marginPct }, what: 'submit' }
  }))

  app.post('/estimates/:id/approve', step('post', async (_tx, p, e) => {
    if (e.status !== 'Submitted') throw conflict(`${e.no} is not waiting for approval.`)
    const t = totals(e)
    if (t.marginPct < MIN_MARGIN && p.roleId !== 'owner') throw forbidden(`Margin ${t.marginPct}% is under the ${MIN_MARGIN}% minimum: the owner must approve.`)
    return { from: ['Submitted'], set: { status: 'Approved', approved_by: p.userId }, what: 'approve' }
  }))

  app.post('/estimates/:id/send', step('create', async (_tx, _p, e) => {
    if (e.status !== 'Approved') throw conflict('Approve the estimate before sending the proposal.')
    return { from: ['Approved'], set: { status: 'Sent' }, what: 'send' }
  }))

  app.post('/estimates/:id/lose', step('create', async (_tx, _p, e, body) => {
    const b = z.object({ reason: z.string().trim().max(300).default('') }).parse(body)
    if (!['Sent', 'Approved'].includes(e.status)) throw conflict('Only a proposal with the customer can be lost.')
    if (!b.reason) throw badRequest('Say why it was lost.')
    return { from: ['Sent', 'Approved'], set: { status: 'Lost', lost_reason: b.reason }, what: 'lose' }
  }))

  /** A copy to change as the next rev; the one it replaces is kept as superseded. */
  app.post('/estimates/:id/revise', step('create', async (tx, p, e, body) => {
    const b = z.object({ note: z.string().trim().max(300).default('') }).parse(body)
    if (e.status === 'Won' || e.status === 'Superseded' || e.status === 'Draft') throw conflict(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}.`)
    const nid = randomUUID()
    const lines = e.lines.map(l => ({ ...l, id: randomUUID() }))
    if ((await tx.query('SELECT 1 FROM estimate WHERE company_id=$1 AND doc_no=$2 AND rev=$3', [p.companyId, e.no, e.rev + 1])).rowCount) throw conflict(`${e.no} rev ${e.rev + 1} already exists.`)
    await tx.query(`INSERT INTO estimate (company_id, id, doc_no, rev, parent_id, doc_date, branch_id, customer_id, title, trade, site, supply, overhead_pct, contingency_pct, markup_pct, valid_days, lines, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [p.companyId, nid, e.no, e.rev + 1, e.id, today(), e.branchId, e.customerId, e.title, e.trade, e.site, e.supply, e.overheadPct, e.contingencyPct, e.markupPct, e.validDays, JSON.stringify(lines), b.note || null, p.userId])
    return { from: ['Submitted', 'Approved', 'Sent', 'Lost'], set: { status: 'Superseded' }, what: 'revise', ret: nid }
  }))

  /** Award: the customer's PO and the dates; the project with the estimate as its budget; a material request for the stock items that are short (to approve as usual). */
  app.post('/estimates/:id/win', step('create', async (tx, p, e, body) => {
    const b = z.object({ customerPo: z.string().trim().max(60).default(''), start: dateStr, end: dateStr }).parse(body)
    if (e.status !== 'Sent' && e.status !== 'Approved') throw conflict('Send the proposal before recording the award.')
    if (!b.customerPo) throw badRequest('Enter the customer\'s PO or LOA number.')
    if (b.end < b.start) throw badRequest('The finish date must be after the start.')
    const t0 = totals(e)
    if (!(t0.sell > 0)) throw badRequest('The estimate has no selling price, so it cannot become a project. Revise it and price the BOQ.')
    // the project: the same as the Projects screen makes (fixed price), with a task for each section of the BOQ
    const projectId = randomUUID()
    const projectNo = await nextDocNo(tx, p.companyId, 'PRJ', b.start)
    const name = `${e.title.slice(0, 160 - b.customerPo.length - 3)} (${b.customerPo})`
    await tx.query(`INSERT INTO project (company_id, id, doc_no, name, customer_id, branch_id, manager_id, start_date, end_date, billing, rate, contract_value, budget_cost, created_by)
                    VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,'fixed',0,$9,$10,$11)`,
      [p.companyId, projectId, projectNo, name, e.customerId, e.branchId, b.start, b.end, t0.sell.toFixed(2), t0.cost.toFixed(2), p.userId])
    const hours = new Map<string, number>()
    for (const l of e.lines) hours.set(l.section, (hours.get(l.section) ?? 0) + (l.subcontract ? 0 : l.qty * l.labourHrs))
    for (const [section, h] of hours) await tx.query('INSERT INTO project_task (company_id, id, doc_no, project_id, title, due_date, est_hours, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [p.companyId, randomUUID(), await nextDocNo(tx, p.companyId, 'TASK', today()), projectId, section, b.end, Math.min(round2(h), 999999.99).toFixed(2), p.userId])
    await audit(tx, p, 'create', 'project', projectId, null, { no: projectNo, name, billing: 'fixed', from: `${e.no} rev ${e.rev}` })
    let mrId: string | null = null
    if (e.supply === 'turnkey') {
      const need = new Map<string, number>()
      for (const l of e.lines) if (l.sku && !l.subcontract) need.set(l.sku, (need.get(l.sku) ?? 0) + l.qty * l.matPer * (1 + l.wastage / 100))
      if (need.size) {
        const stock = new Map((await tx.query<{ sku: string; q: string }>(`SELECT sku, sum(on_hand)::text AS q FROM stock_balance WHERE company_id=$1 AND sku = ANY($2) GROUP BY sku`, [p.companyId, [...need.keys()]])).rows.map(r => [r.sku, Number(r.q)]))
        const short = [...need].map(([sku, q]) => ({ sku, qty: Math.max(0, Math.ceil(q - 1e-9) - (stock.get(sku) ?? 0)) })).filter(x => x.qty > 0)
        const wh = (await tx.query<{ id: string }>(`SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY id LIMIT 1`, [p.companyId, e.branchId])).rows[0]?.id
        if (short.length && wh) {
          mrId = randomUUID()
          const t = today(), before = new Date(`${b.start}T00:00:00Z`); before.setUTCDate(before.getUTCDate() - 3)
          const neededBy = before.toISOString().slice(0, 10) < t ? t : before.toISOString().slice(0, 10)
          const mrNo = await nextDocNo(tx, p.companyId, 'MR', t)
          await tx.query(`INSERT INTO material_request (company_id, id, doc_no, doc_date, needed_by, wh, branch_id, purpose, status, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Awaiting approval',$9)`,
            [p.companyId, mrId, mrNo, t, neededBy, wh, e.branchId, `${e.no} ${e.title}: material take-off (${b.customerPo})`.slice(0, 200), p.userId])
          let n = 0
          for (const l of short) await tx.query('INSERT INTO material_request_line (company_id, mr_id, line_no, sku, qty) VALUES ($1,$2,$3,$4,$5)', [p.companyId, mrId, ++n, l.sku, l.qty.toFixed(4)])
          await audit(tx, p, 'create', 'material_request', mrId, null, { docNo: mrNo, from: `${e.no} rev ${e.rev}`, lines: short })
          await startMR(tx, p, mrId, e.branchId)
        }
      }
    }
    return { from: ['Sent', 'Approved'], set: { status: 'Won', customer_po: b.customerPo, start_date: b.start, end_date: b.end, mr_id: mrId, project_id: projectId }, what: 'win' }
  }))
}
