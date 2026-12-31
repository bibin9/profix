import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { orHold } from './postingDrafts.js'
import { insertMR, canRaiseMR } from './procurement.js'
import { postWorkBill } from './purchase.js'
import { gatePosting } from '../process/posting.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, seesStockCost, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, r4, parseDec, Decimal } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { itemPosting } from '../itemLedger.js'
import { stockIn, stockOut, stockItem, warehouse, checkQty, today } from '../stock.js'
import { BatchInZ } from '../batchz.js'
import { me } from '../app.js'

/* Manufacturing (31 Dec): the screens that until now worked only in the browser demo.

   A bill of materials (BOM) is a master: it is saved, and never changed afterwards, because the orders made from it follow
   it; a new recipe is a copy that is made the default. A work order is saved as a draft and submitted; nothing moves in the
   stock or the books until production is booked on it. A production run takes its components out of the store at cost and
   brings the finished goods in at materials plus work: Dr Inventory (finished), Cr Inventory (components), Cr Manufacturing
   Overhead Absorbed. A subcontract order sends the components to the workshop's own store (still our stock), takes the
   finished goods in at materials plus the workshop's charge (Cr Goods Received Not Invoiced), and its bill clears that.

   What a run uses is worked out on everything made so far, so several small runs never use more than one large one. */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const dec = (field: string, dp: number, o: { zero?: boolean; missing?: string } = {}) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp, max: '9999999' })
    if (!o.zero && d.isZero()) throw new Error(o.missing ?? `${field} must be more than zero`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const sku = z.string().trim().toUpperCase().min(1)
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const max0 = (d: Decimal) => Decimal.max(d, 0)
const idOf = (req: { params: unknown }) => (req.params as { id: string }).id
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches

/* ---- bills of materials ---------------------------------------------------------------------------------- */
interface Operation { name: string; minutes: number; ratePerHour: number }
interface BomLine { sku: string; qty: string; decimals: number; name: string }
interface Bom { id: string; docNo: string; date: string; sku: string; name: string; decimals: number; qty: string; operations: Operation[]; isDefault: boolean; active: boolean; lines: BomLine[] }

const BomIn = z.object({
  sku: z.string().trim().toUpperCase().min(1, 'Choose the item this makes.'), qty: dec('Quantity', 4, { missing: 'Enter how many the recipe makes.' }),
  lines: z.array(z.object({ sku, qty: dec('Quantity', 4) })).min(1, 'Add at least one component.').max(200),
  operations: z.array(z.object({ name: z.string().trim().min(1, 'Each operation needs a name, minutes and an hourly rate.').max(80), minutes: dec('Minutes', 2, { zero: true }), ratePerHour: dec('Rate per hour', 2, { zero: true }) })).max(50).default([]),
})

async function readBoms(tx: Tx, companyId: string, ids?: string[]): Promise<Bom[]> {
  const heads = (await tx.query<Omit<Bom, 'lines'>>(
    `SELECT b.id, b.doc_no AS "docNo", to_char(b.doc_date,'YYYY-MM-DD') AS date, b.sku, i.name, u.decimals, b.qty, b.operations, b.is_default AS "isDefault", b.active
       FROM bom b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
      WHERE b.company_id=$1 AND ($2::text[] IS NULL OR b.id = ANY($2)) ORDER BY b.doc_date, b.doc_no`, [companyId, ids ?? null])).rows
  const lines = (await tx.query<BomLine & { bomId: string }>(
    `SELECT l.bom_id AS "bomId", l.sku, l.qty, u.decimals, i.name FROM bom_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
      WHERE l.company_id=$1 AND ($2::text[] IS NULL OR l.bom_id = ANY($2)) ORDER BY l.bom_id, l.line_no`, [companyId, ids ?? null])).rows
  const by = new Map<string, BomLine[]>()
  for (const { bomId, ...l } of lines) { const a = by.get(bomId); if (a) a.push(l); else by.set(bomId, [l]) }
  return heads.map(h => ({ ...h, lines: by.get(h.id) ?? [] }))
}
async function activeBom(tx: Tx, companyId: string, id: string): Promise<Bom> {
  const b = (await readBoms(tx, companyId, [id]))[0]
  if (!b || !b.active) throw badRequest('Choose an active bill of materials.')
  return b
}
/** The components of so many finished units, each rounded up to what its unit allows. */
const needFor = (b: Bom, made: Decimal.Value) => b.lines.map(l => ({ sku: l.sku, decimals: l.decimals, qty: D(l.qty).mul(made).div(b.qty).toDecimalPlaces(l.decimals, Decimal.ROUND_UP) }))
/** What the next `qty` units use after `made` were made. */
function needNext(b: Bom, made: Decimal, qty: Decimal) {
  const before = needFor(b, made)
  return needFor(b, made.plus(qty)).map((l, i) => ({ sku: l.sku, decimals: l.decimals, qty: l.qty.minus(before[i]!.qty) }))
}
const opsCost = (b: Bom, qty: Decimal) => r2(b.operations.reduce((s, o) => s.plus(D(o.minutes).mul(o.ratePerHour).div(60)), D(0)).mul(qty).div(b.qty))

/** On hand less reserved, by store and item. */
async function freeStock(tx: Tx, companyId: string, skus: string[]) {
  const r = await tx.query<{ sku: string; wh: string; free: string }>('SELECT sku, wh, on_hand - reserved AS free FROM stock_balance WHERE company_id=$1 AND sku = ANY($2)', [companyId, [...new Set(skus)]])
  const m = new Map(r.rows.map(x => [`${x.wh}|${x.sku}`, D(x.free)]))
  return (wh: string, s: string) => m.get(`${wh}|${s}`) ?? D(0)
}
/** Lock the cost rows of every item a posting moves, always in the same order, so two postings never wait for each other. */
const lockCosts = (tx: Tx, companyId: string, skus: string[]) => tx.query('SELECT 1 FROM item_cost WHERE company_id=$1 AND sku = ANY($2) ORDER BY sku FOR UPDATE', [companyId, skus])
const listShort = (l: { sku: string; qty: Decimal }[]) => l.map(x => `${x.qty.toFixed()} × ${x.sku}`).join(', ')

/* ---- work orders ----------------------------------------------------------------------------------------- */
interface Run { id: string; docNo: string; date: string; qty: string; material: string; opsCost: string; unitCost: string; note: string; by: string | null; used: { sku: string; qty: string }[] }
interface Wo { id: string; docNo: string; date: string; bomId: string; sku: string; qty: string; wh: string; branchId: string; planned: string; status: string; mrIds: string[]; version: number; runs: Run[]
  mrs: { id: string; docNo: string; status: string; lines: { sku: string; qty: string }[] }[] }
const LIVE = ['Not started', 'In process']
/** Requests still on their way: what they ask for is not asked for again. */
const MR_OPEN = ['Draft', 'Awaiting approval', 'Approved', 'Partly fulfilled']
const madeOn = (w: Wo) => w.runs.reduce((s, r) => s.plus(r.qty), D(0))

async function readWos(tx: Tx, p: Principal, ids?: string[]): Promise<Wo[]> {
  const heads = (await tx.query<Omit<Wo, 'runs' | 'mrs'>>(
    `SELECT id, doc_no AS "docNo", to_char(doc_date,'YYYY-MM-DD') AS date, bom_id AS "bomId", sku, qty, wh, branch_id AS "branchId", to_char(planned,'YYYY-MM-DD') AS planned, status, mr_ids AS "mrIds", version
       FROM work_order WHERE company_id=$1 AND ($2::text[] IS NULL OR branch_id = ANY($2)) AND ($3::text[] IS NULL OR id = ANY($3))
      ORDER BY (status IN ('Completed','Cancelled')), doc_date DESC, doc_no DESC LIMIT 1000`, [p.companyId, branchesOf(p), ids ?? null])).rows
  if (!heads.length) return []
  const runs = (await tx.query<Run & { woId: string }>(
    `SELECT r.work_order_id AS "woId", r.id, r.doc_no AS "docNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.qty, r.material, r.ops_cost AS "opsCost", r.unit_cost AS "unitCost", r.note, r.used, u.name AS by
       FROM production_run r LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.posted_by WHERE r.company_id=$1 AND r.work_order_id = ANY($2) ORDER BY r.doc_no`, [p.companyId, heads.map(h => h.id)])).rows
  const mrs = (await tx.query<Wo['mrs'][number]>(
    `SELECT m.id, m.doc_no AS "docNo", m.status, (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty::text)) FROM material_request_line l WHERE l.company_id=m.company_id AND l.mr_id=m.id) AS lines
       FROM material_request m WHERE m.company_id=$1 AND m.id = ANY($2) ORDER BY m.doc_no`, [p.companyId, heads.flatMap(h => h.mrIds)])).rows
  return heads.map(h => ({ ...h, runs: runs.filter(r => r.woId === h.id).map(({ woId: _w, ...r }) => r), mrs: mrs.filter(m => h.mrIds.includes(m.id)) }))
}
type Free = (wh: string, sku: string) => Decimal
/** What the order still needs, what is free for it, what is short, and the part of that nobody has asked for yet. */
function woNeeds(w: Wo, b: Bom, free: Free) {
  const made = madeOn(w)
  const live = LIVE.includes(w.status) || w.status === 'Draft'
  return needNext(b, made, live ? D(w.qty).minus(made) : D(0)).map(l => {
    const net = free(w.wh, l.sku), short = max0(l.qty.minus(net))
    const asked = w.mrs.filter(m => MR_OPEN.includes(m.status)).flatMap(m => m.lines).filter(x => x.sku === l.sku).reduce((s, x) => s.plus(x.qty), D(0))
    return { sku: l.sku, decimals: l.decimals, need: l.qty, net, short, ask: max0(short.minus(asked)) }
  })
}
/** How many more can be made with what is in the store. */
function canMake(w: Wo, b: Bom, free: Free) {
  const made = madeOn(w), used = needFor(b, made)
  return b.lines.reduce((m, l, i) => Decimal.min(m, max0(max0(free(w.wh, l.sku)).plus(used[i]!.qty).mul(b.qty).div(l.qty).minus(made))), D(w.qty).minus(made)).toDecimalPlaces(b.decimals, Decimal.ROUND_DOWN)
}
function woOut(p: Principal, w: Wo, b: Bom, free: Free) {
  const needs = woNeeds(w, b, free), live = LIVE.includes(w.status), most = live ? canMake(w, b, free) : D(0), cost = seesStockCost(p)
  const actions: string[] = [], create = can(p, 'manufacturing', 'create'), post = can(p, 'manufacturing', 'post')
  if (canBranch(p, w.branchId)) {
    if (w.status === 'Draft' && create) actions.push('edit', 'submit')
    if (live && create && canRaiseMR(p) && needs.some(n => n.ask.gt(0))) actions.push('request')
    if (live && post) { if (most.gt(0)) actions.push('produce'); actions.push(w.runs.length ? 'close_short' : 'cancel') }
  }
  return { ...w, mrs: w.mrs.map(({ lines: _l, ...m }) => m), runs: w.runs.map(r => ({ ...r, ...(cost ? {} : { material: null, opsCost: null, unitCost: null }) })),
    needs: needs.map(n => ({ sku: n.sku, decimals: n.decimals, need: n.need.toFixed(), net: n.net.toFixed(), short: n.short.toFixed() })), canMake: most.toFixed(), actions }
}
/** The open orders in turn, the earliest first, each taking its part of the free stock: what each still has to ask for. */
function planAsk(wos: Wo[], boms: Map<string, Bom>, free: Free) {
  const taken = new Map<string, Decimal>(), out: { wo: Wo; ask: { sku: string; qty: Decimal }[] }[] = []
  const left: Free = (wh, s) => free(wh, s).minus(taken.get(`${wh}|${s}`) ?? 0)
  for (const w of wos.filter(x => LIVE.includes(x.status)).sort((a, b) => a.planned.localeCompare(b.planned) || a.docNo.localeCompare(b.docNo))) {
    const needs = woNeeds(w, boms.get(w.bomId)!, left), ask = needs.filter(n => n.ask.gt(0)).map(n => ({ sku: n.sku, qty: n.ask }))
    if (ask.length) out.push({ wo: w, ask })
    for (const n of needs) taken.set(`${w.wh}|${n.sku}`, (taken.get(`${w.wh}|${n.sku}`) ?? D(0)).plus(Decimal.min(n.need, max0(n.net))))
  }
  return out
}
async function wosOut(tx: Tx, p: Principal, ids?: string[]) {
  const wos = await readWos(tx, p, ids)
  if (!wos.length) return []
  const boms = new Map((await readBoms(tx, p.companyId, [...new Set(wos.map(w => w.bomId))])).map(b => [b.id, b]))
  const free = await freeStock(tx, p.companyId, [...boms.values()].flatMap(b => b.lines.map(l => l.sku)))
  const plan = !ids && can(p, 'manufacturing', 'create') && canRaiseMR(p) ? new Set(planAsk(wos, boms, free).map(x => x.wo.id)) : new Set<string>()
  return wos.map(w => ({ ...woOut(p, w, boms.get(w.bomId)!, free), planAsk: plan.has(w.id) }))
}
const woOne = async (tx: Tx, p: Principal, id: string) => (await wosOut(tx, p, [id]))[0]!
async function lockWo(tx: Tx, p: Principal, id: string): Promise<Wo> {
  await tx.query('SELECT 1 FROM work_order WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const w = (await readWos(tx, p, [id]))[0]
  if (!w) throw notFound('Work order')
  return w
}
const WoIn = z.object({ bomId: z.string({ error: 'Choose an active bill of materials.' }).min(1, 'Choose an active bill of materials.'), qty: dec('Quantity', 4, { missing: 'Enter the quantity to make.' }),
  wh: z.string().min(1, 'Choose the warehouse the materials come from.'), planned: dateStr })
/** Ask the buyers for what an order is short of. */
async function requestFor(tx: Tx, p: Principal, w: Wo, lines: { sku: string; qty: Decimal }[], ip?: string) {
  const t = today()
  const mr = await insertMR(tx, p, { wh: w.wh, neededBy: w.planned > t ? w.planned : addDays(t, 3), purpose: `Materials for ${w.docNo} (${D(w.qty).toFixed()} × ${w.sku})`, lines: lines.map(l => ({ ...l, description: '' })), draft: false }, ip)
  await tx.query('UPDATE work_order SET mr_ids = mr_ids || $3::text, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, w.id, mr.id])
  await audit(tx, p, 'request_materials', 'work_order', w.id, null, { request: mr.docNo, lines: lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, ip)
  return mr
}

/* ---- what production and a subcontractor's receipt post ---------------------------------------------------- */
const Made = { batches: z.array(BatchInZ).max(200).optional() }
interface Make { type: 'WO' | 'SCO'; id: string; no: string; date: string; from: { id: string; name: string }; to: { id: string; name: string; branchId: string }; sku: string; qty: Decimal; used: { sku: string; qty: Decimal }[]
  added: Decimal; credit: PostLine; batches?: z.infer<typeof BatchInZ>[]; partyId?: string; narration: string }
/** Components out, finished goods in at what they cost plus the work, and the journal. */
async function postMake(tx: Tx, p: Principal, m: Make) {
  const it = await stockItem(tx, p.companyId, m.sku)
  checkQty(m.qty, it.decimals, m.sku)
  const used = m.used.filter(u => u.qty.gt(0)).sort((a, b) => (a.sku < b.sku ? -1 : 1))
  await lockCosts(tx, p.companyId, [m.sku, ...used.map(u => u.sku)])
  const doc = { companyId: p.companyId, userId: p.userId, date: m.date, docType: m.type, docId: m.id, docNo: m.no, partyId: m.partyId ?? null }
  const led = await itemPosting(tx, p.companyId, [m.sku, ...used.map(u => u.sku)])
  const jl: PostLine[] = []
  let material = D(0)
  for (const u of used) {
    const out = await stockOut(tx, doc, { sku: u.sku, wh: m.from.id, qty: u.qty, kind: 'adjust_out', leavesCompany: true, whName: m.from.name })
    material = material.plus(out.value)
    jl.push({ ...led.to('inventory', u.sku), credit: out.value })
  }
  const unitCost = material.plus(m.added).div(m.qty)
  const got = await stockIn(tx, doc, { sku: m.sku, wh: m.to.id, qty: m.qty, unitCost, kind: 'adjust_in', newStock: true, batches: m.batches })
  jl.unshift({ ...led.to('inventory', m.sku), debit: got.value })
  jl.push({ ...m.credit, credit: got.value.minus(material) })
  await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: m.date, branchId: m.to.branchId, sourceType: m.type === 'WO' ? 'work_order' : 'subcontract_order', sourceId: m.id, narration: m.narration, lines: jl })
  return { material, unitCost: r4(unitCost), used: JSON.stringify(used.map(u => ({ sku: u.sku, qty: u.qty.toFixed() }))) }
}

/* ---- subcontract orders ---------------------------------------------------------------------------------- */
interface Rec { id: string; docNo: string; date: string; qty: string; material: string; service: string; unitCost: string; billId: string | null; billNo: string | null }
interface Sco { id: string; docNo: string; date: string; expected: string; supplierId: string; supplierName: string; bomId: string; sku: string; qty: string; rate: string; wh: string; subWh: string | null; branchId: string; status: string; version: number
  sent: { sku: string; qty: string }[]; receipts: Rec[] }
const AWAY = ['At subcontractor', 'Partly received']
const gotOn = (o: Sco) => o.receipts.reduce((s, r) => s.plus(r.qty), D(0))
const sentOf = (o: Sco, s: string) => D(o.sent.find(x => x.sku === s)?.qty ?? 0)
async function readScos(tx: Tx, p: Principal, ids?: string[]): Promise<Sco[]> {
  const heads = (await tx.query<Omit<Sco, 'sent' | 'receipts'>>(
    `SELECT o.id, o.doc_no AS "docNo", to_char(o.doc_date,'YYYY-MM-DD') AS date, to_char(o.expected,'YYYY-MM-DD') AS expected, o.supplier_id AS "supplierId", s.name AS "supplierName", o.bom_id AS "bomId", o.sku, o.qty, o.rate, o.wh,
            o.sub_wh AS "subWh", o.branch_id AS "branchId", o.status, o.version
       FROM subcontract_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
      WHERE o.company_id=$1 AND ($2::text[] IS NULL OR o.branch_id = ANY($2)) AND ($3::text[] IS NULL OR o.id = ANY($3)) ORDER BY o.doc_date DESC, o.doc_no DESC LIMIT 1000`, [p.companyId, branchesOf(p), ids ?? null])).rows
  if (!heads.length) return []
  const all = heads.map(h => h.id)
  const sent = (await tx.query<{ id: string; sku: string; qty: string }>('SELECT subcontract_id AS id, sku, sum(qty) AS qty FROM subcontract_sent WHERE company_id=$1 AND subcontract_id = ANY($2) GROUP BY 1, 2 ORDER BY 2', [p.companyId, all])).rows
  // a bill deleted since no longer counts: row security hides it, and the work is there to bill again
  const recs = (await tx.query<Rec & { sco: string }>(
    `SELECT r.subcontract_id AS sco, r.id, r.doc_no AS "docNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.qty, r.material, r.service, r.unit_cost AS "unitCost", b.id AS "billId", b.doc_no AS "billNo"
       FROM subcontract_receipt r LEFT JOIN purchase_bill b ON b.company_id=r.company_id AND b.id=r.bill_id WHERE r.company_id=$1 AND r.subcontract_id = ANY($2) ORDER BY r.doc_no`, [p.companyId, all])).rows
  return heads.map(h => ({ ...h, sent: sent.filter(s => s.id === h.id).map(s => ({ sku: s.sku, qty: s.qty })), receipts: recs.filter(r => r.sco === h.id).map(({ sco: _s, ...r }) => r) }))
}
const toSend = (o: Sco, b: Bom) => needFor(b, o.qty).map(n => ({ ...n, qty: max0(n.qty.minus(sentOf(o, n.sku))) })).filter(n => n.qty.gt(0))
function scoOut(p: Principal, o: Sco, b: Bom, free: Free) {
  const actions: string[] = [], cost = seesStockCost(p)
  if (canBranch(p, o.branchId)) {
    const create = can(p, 'manufacturing', 'create'), post = can(p, 'manufacturing', 'post')
    if (o.status === 'Draft' && create) actions.push('edit', 'submit')
    if (o.status === 'To send' && post) { if (toSend(o, b).every(l => free(o.wh, l.sku).gte(l.qty))) actions.push('send'); actions.push('cancel') }
    if (AWAY.includes(o.status) && post) actions.push('receive', 'close')
    if (o.receipts.some(r => !r.billId) && can(p, 'finance', 'create')) actions.push('bill')
  }
  const away = !['Draft', 'Cancelled', 'Received'].includes(o.status), used = needFor(b, gotOn(o))
  return { ...o, receipts: o.receipts.map(r => ({ ...r, ...(cost ? {} : { material: null, unitCost: null }) })),
    needs: needFor(b, o.qty).map((n, i) => ({ sku: n.sku, need: n.qty.toFixed(), sent: sentOf(o, n.sku).toFixed(), left: away ? max0(n.qty.minus(sentOf(o, n.sku))).toFixed() : '0', here: max0(free(o.wh, n.sku)).toFixed(),
      there: AWAY.includes(o.status) ? max0(sentOf(o, n.sku).minus(used[i]!.qty)).toFixed() : '0' })), actions }
}
async function scosOut(tx: Tx, p: Principal, ids?: string[]) {
  const list = await readScos(tx, p, ids)
  if (!list.length) return []
  const boms = new Map((await readBoms(tx, p.companyId, [...new Set(list.map(o => o.bomId))])).map(b => [b.id, b]))
  const free = await freeStock(tx, p.companyId, [...boms.values()].flatMap(b => b.lines.map(l => l.sku)))
  return list.map(o => scoOut(p, o, boms.get(o.bomId)!, free))
}
const scoOne = async (tx: Tx, p: Principal, id: string) => (await scosOut(tx, p, [id]))[0]!
async function lockSco(tx: Tx, p: Principal, id: string): Promise<Sco> {
  await tx.query('SELECT 1 FROM subcontract_order WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const o = (await readScos(tx, p, [id]))[0]
  if (!o) throw notFound('Subcontract order')
  return o
}
const setSco = (tx: Tx, p: Principal, id: string, status: string) => tx.query('UPDATE subcontract_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, status])
const ScoIn = z.object({ supplierId: z.string().min(1, 'Choose the subcontractor.'), bomId: z.string().min(1, 'Choose an active bill of materials.'), qty: dec('Quantity', 4, { missing: 'Enter the quantity to make.' }),
  rate: dec('Charge per unit', 2, { missing: "Enter the subcontractor's charge per unit." }), wh: z.string().min(1, 'Choose our warehouse for materials and finished goods.'), date: docDate, expected: dateStr.optional() })
async function checkSco(tx: Tx, p: Principal, b: z.infer<typeof ScoIn>) {
  const s = (await tx.query<{ name: string; active: boolean }>(`SELECT name, active FROM party WHERE company_id=$1 AND id=$2 AND kind='supplier'`, [p.companyId, b.supplierId])).rows[0]
  if (!s) throw badRequest('Choose the subcontractor.')
  if (!s.active) throw badRequest(`${s.name} is inactive.`)
  const bom = await activeBom(tx, p.companyId, b.bomId)
  checkQty(b.qty, bom.decimals, bom.sku)
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  const expected = b.expected ?? addDays(b.date, 10)
  if (expected < b.date) throw badRequest('The expected date cannot be before the order date.')
  return { bom, w, expected }
}
/** The store that stands for the subcontractor's premises: made the first time goods go to them from this branch. */
async function subStore(tx: Tx, p: Principal, supplierId: string, branchId: string) {
  const find = async () => (await tx.query<{ id: string; name: string }>('SELECT id, name FROM warehouse WHERE company_id=$1 AND subcontractor_id=$2 AND branch_id=$3', [p.companyId, supplierId, branchId])).rows[0]
  const had = await find()
  if (had) return had
  const s = (await tx.query<{ code: string; name: string; branch: string }>(`SELECT p.code, p.name, b.code AS branch FROM party p, branch b WHERE p.company_id=$1 AND p.id=$2 AND b.company_id=$1 AND b.id=$3`, [p.companyId, supplierId, branchId])).rows[0]!
  const code = `SUB-${s.code.replace(/\W/g, '')}-${s.branch}`.toUpperCase()
  await tx.query('INSERT INTO warehouse (company_id, id, code, name, branch_id, active, subcontractor_id) VALUES ($1,$2,$3,$4,$5,false,$6) ON CONFLICT DO NOTHING', [p.companyId, `WH-${code}`, code, `At ${s.name} (subcontractor)`.slice(0, 120), branchId, supplierId])
  const made = await find()
  if (!made) throw conflict(`A warehouse with the code ${code} already exists. Rename the supplier's code and try again.`)
  await audit(tx, p, 'create', 'warehouse', made.id, null, { code, name: made.name, subcontractor: supplierId })
  return made
}
/** Goods to the subcontractor or back: they stay our stock at the same value, so nothing is posted in the books. */
async function moveBetween(tx: Tx, p: Principal, o: Sco, no: string, date: string, from: { id: string; name: string }, to: { id: string }, lines: { sku: string; qty: Decimal }[]) {
  const doc = { companyId: p.companyId, userId: p.userId, date, docType: 'SCO', docId: o.id, docNo: no, partyId: o.supplierId }
  await lockCosts(tx, p.companyId, lines.map(l => l.sku))
  for (const l of [...lines].sort((a, b) => (a.sku < b.sku ? -1 : 1))) {
    const out = await stockOut(tx, doc, { sku: l.sku, wh: from.id, qty: l.qty, kind: 'transfer_out', leavesCompany: false, whName: from.name })
    await stockIn(tx, doc, { sku: l.sku, wh: to.id, qty: l.qty, unitCost: out.unitCost, kind: 'transfer_in', newStock: false, value: out.value, ...(out.batches.length ? { batches: out.batches } : {}) })
  }
}

export async function manufacturingRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/boms', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'view')
    return withCompany(db, p.companyId, async tx => {
      const boms = await readBoms(tx, p.companyId), cost = seesStockCost(p)
      const costs = cost ? new Map((await tx.query<{ sku: string; cost: string }>(
        `SELECT i.sku, CASE WHEN c.qty > 0 OR c.avg_cost > 0 THEN c.avg_cost ELSE i.std_cost END AS cost FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku = ANY($2)`,
        [p.companyId, [...new Set(boms.flatMap(b => b.lines.map(l => l.sku)))]])).rows.map(r => [r.sku, r.cost])) : null
      return boms.map(b => ({ ...b, lines: b.lines.map(l => ({ ...l, cost: costs?.get(l.sku) ?? null })) }))
    })
  })

  app.post('/boms', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    const b = BomIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const it = await stockItem(tx, p.companyId, b.sku)
      checkQty(b.qty, it.decimals, b.sku)
      if (b.lines.some(l => l.sku === b.sku)) throw badRequest('An item cannot be a component of itself.')
      if (new Set(b.lines.map(l => l.sku)).size !== b.lines.length) throw badRequest('Each component once, please.')
      for (const l of b.lines) { const c = await stockItem(tx, p.companyId, l.sku); checkQty(l.qty, c.decimals, l.sku) }
      // two people making the first recipe of an item at once: one of them is the default
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bom:${p.companyId}:${b.sku}`])
      const first = !(await tx.query('SELECT 1 FROM bom WHERE company_id=$1 AND sku=$2 AND is_default', [p.companyId, b.sku])).rowCount
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'BOM', today())
      const operations = b.operations.map(o => ({ name: o.name, minutes: o.minutes.toNumber(), ratePerHour: o.ratePerHour.toNumber() }))
      await tx.query('INSERT INTO bom (company_id, id, doc_no, doc_date, sku, qty, operations, is_default, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [p.companyId, id, docNo, today(), b.sku, b.qty.toFixed(4), JSON.stringify(operations), first, p.userId])
      for (const [i, l] of b.lines.entries()) await tx.query('INSERT INTO bom_line (company_id, bom_id, line_no, sku, qty) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, i + 1, l.sku, l.qty.toFixed(4)])
      await audit(tx, p, 'create', 'bom', id, null, { docNo, sku: b.sku, qty: b.qty.toFixed(), lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })), operations }, req.ip)
      return { id, docNo, isDefault: first }
    })
  })

  /** The recipe new work orders of the item start with. */
  app.post('/boms/:id/default', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    return withCompany(db, p.companyId, async tx => {
      const b = await activeBom(tx, p.companyId, idOf(req))
      if (b.isDefault) throw conflict(`${b.docNo} is already the default for ${b.sku}.`)
      await tx.query('UPDATE bom SET is_default=false WHERE company_id=$1 AND sku=$2 AND is_default', [p.companyId, b.sku])
      await tx.query('UPDATE bom SET is_default=true WHERE company_id=$1 AND id=$2', [p.companyId, b.id])
      await audit(tx, p, 'make_default', 'bom', b.id, null, { docNo: b.docNo, sku: b.sku }, req.ip)
      return { id: b.id, docNo: b.docNo }
    })
  })

  // ---- work orders
  app.get('/work-orders', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'view')
    return withCompany(db, p.companyId, tx => wosOut(tx, p))
  })

  const checkWo = async (tx: Tx, p: Principal, b: z.infer<typeof WoIn>) => {
    const bom = await activeBom(tx, p.companyId, b.bomId)
    await stockItem(tx, p.companyId, bom.sku)
    checkQty(b.qty, bom.decimals, bom.sku)
    const w = await warehouse(tx, p.companyId, b.wh)
    requireBranch(p, w.branchId)
    return { bom, w }
  }
  /** Save: a draft. Nothing is made or moved until it is submitted and production is booked on it. */
  app.post('/work-orders', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    const b = WoIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const { bom, w } = await checkWo(tx, p, b)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'WO', today())
      await tx.query(`INSERT INTO work_order (company_id, id, doc_no, doc_date, bom_id, sku, qty, wh, branch_id, planned, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Draft',$11)`,
        [p.companyId, id, docNo, today(), bom.id, bom.sku, b.qty.toFixed(4), w.id, w.branchId, b.planned, p.userId])
      await audit(tx, p, 'create', 'work_order', id, null, { docNo, sku: bom.sku, qty: b.qty.toFixed(), bom: bom.docNo, wh: w.name, planned: b.planned }, req.ip)
      return woOne(tx, p, id)
    })
  })
  app.put('/work-orders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    const b = WoIn.extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, idOf(req))
      if (wo.status !== 'Draft') throw conflict(`${wo.docNo} is ${wo.status.toLowerCase()}. Only a draft can be changed.`)
      if (wo.version !== b.version) throw conflict('Someone else changed this work order after you opened it. Reload and try again.')
      const { bom, w } = await checkWo(tx, p, b)
      await tx.query('UPDATE work_order SET bom_id=$3, sku=$4, qty=$5, wh=$6, branch_id=$7, planned=$8, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, wo.id, bom.id, bom.sku, b.qty.toFixed(4), w.id, w.branchId, b.planned])
      await audit(tx, p, 'update', 'work_order', wo.id, { sku: wo.sku, qty: D(wo.qty).toFixed(), wh: wo.wh, planned: wo.planned }, { sku: bom.sku, qty: b.qty.toFixed(), wh: w.id, planned: b.planned }, req.ip)
      return woOne(tx, p, wo.id)
    })
  })
  app.post('/work-orders/:id/submit', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    return withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, idOf(req))
      if (wo.status !== 'Draft') throw conflict(`${wo.docNo} is already submitted (${wo.status.toLowerCase()}).`)
      await activeBom(tx, p.companyId, wo.bomId)
      await tx.query(`UPDATE work_order SET status='Not started', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, wo.id])
      await audit(tx, p, 'submit', 'work_order', wo.id, { status: 'Draft' }, { status: 'Not started' }, req.ip)
      return woOne(tx, p, wo.id)
    })
  })

  /** A material request for what this order is short of and nobody has asked for yet. */
  app.post('/work-orders/:id/request-materials', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    return withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, idOf(req))
      if (!LIVE.includes(wo.status)) throw conflict(`${wo.docNo} is ${wo.status.toLowerCase()}.`)
      const bom = (await readBoms(tx, p.companyId, [wo.bomId]))[0]!
      const needs = woNeeds(wo, bom, await freeStock(tx, p.companyId, bom.lines.map(l => l.sku)))
      if (!needs.some(n => n.short.gt(0))) throw conflict('Nothing is short: all materials are in stock.')
      const ask = needs.filter(n => n.ask.gt(0))
      if (!ask.length) throw conflict(`What is short is already requested: ${wo.mrs.filter(m => MR_OPEN.includes(m.status)).map(m => m.docNo).join(', ')}.`)
      const mr = await requestFor(tx, p, wo, ask.map(n => ({ sku: n.sku, qty: n.ask })), req.ip)
      return { ...(await woOne(tx, p, wo.id)), request: { id: mr.id, docNo: mr.docNo } }
    })
  })
  /** The Production Plan's button: every open order in turn, the earliest first, each taking its part of the free stock. */
  app.post('/work-orders/request-materials', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    return withCompany(db, p.companyId, async tx => {
      await tx.query(`SELECT 1 FROM work_order WHERE company_id=$1 AND status = ANY($2) ORDER BY id FOR UPDATE`, [p.companyId, LIVE])
      const wos = await readWos(tx, p), made: string[] = []
      const boms = new Map((await readBoms(tx, p.companyId, [...new Set(wos.map(w => w.bomId))])).map(b => [b.id, b]))
      const free = await freeStock(tx, p.companyId, [...boms.values()].flatMap(b => b.lines.map(l => l.sku)))
      for (const x of planAsk(wos, boms, free)) made.push((await requestFor(tx, p, x.wo, x.ask, req.ip)).docNo)
      if (!made.length) throw conflict('Nothing to request: every shortage is already requested or in stock.')
      return { requests: made }
    })
  })

  /** Book what was made: some or all of the order. */
  app.post('/work-orders/:id/produce', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    const id = idOf(req)
    const b = z.object({ qty: dec('Quantity', 4, { missing: 'Enter the quantity made.' }), date: docDate, passed: z.boolean().default(true), note: z.string().trim().max(300).default(''), ...Made }).parse(req.body)
    return orHold(app, req, { docType: 'stock_entry', path: `/work-orders/${id}/produce`, payload: req.body, text: 'Production booked on a work order',
      shown: async tx => (await tx.query<{ sku: string }>('SELECT sku FROM work_order WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows.map(r => ({ sku: r.sku, qty: b.qty.toFixed() })) }, () => withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, id)
      if (wo.status === 'Draft') throw conflict(`${wo.docNo} is a draft. Submit it first.`)
      if (!LIVE.includes(wo.status)) throw conflict(`${wo.docNo} is ${wo.status.toLowerCase()}.`)
      const bom = (await readBoms(tx, p.companyId, [wo.bomId]))[0]!, made = madeOn(wo), left = D(wo.qty).minus(made)
      if (b.qty.gt(left)) throw conflict(`Only ${left.toFixed()} left to make on ${wo.docNo}.`)
      if (!b.passed) throw conflict(`Quality inspection failed: ${b.note || 'no note'}. Fix the units before receiving them.`)
      const w = await warehouse(tx, p.companyId, wo.wh)
      const used = needNext(bom, made, b.qty), free = await freeStock(tx, p.companyId, used.map(u => u.sku))
      const short = used.map(u => ({ sku: u.sku, qty: max0(u.qty.minus(free(wo.wh, u.sku))) })).filter(u => u.qty.gt(0))
      if (short.length) throw conflict(`Not enough materials in stock: ${listShort(short)}. Request them first.`)
      const runId = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'MFG', b.date), ops = opsCost(bom, b.qty)
      const r = await postMake(tx, p, { type: 'WO', id: wo.id, no: docNo, date: b.date, from: w, to: w, sku: wo.sku, qty: b.qty, used, added: ops, credit: { purpose: 'mfg_absorbed' }, batches: b.batches,
        narration: `${docNo}: made ${b.qty.toFixed()} × ${wo.sku} on ${wo.docNo}` })
      await tx.query('INSERT INTO production_run (company_id, id, doc_no, work_order_id, doc_date, sku, qty, material, ops_cost, unit_cost, used, note, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
        [p.companyId, runId, docNo, wo.id, b.date, wo.sku, b.qty.toFixed(4), r.material.toFixed(2), ops.toFixed(2), r.unitCost.toFixed(4), r.used, b.note, p.userId])
      gatePosting(tx, p, 'stock_entry', runId)
      const status = b.qty.eq(left) ? 'Completed' : 'In process'
      await tx.query('UPDATE work_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, wo.id, status])
      await audit(tx, p, 'produce', 'work_order', wo.id, { status: wo.status }, { status, run: docNo, qty: b.qty.toFixed(), ...(b.note ? { inspection: b.note } : {}) }, req.ip)
      return { ...(await woOne(tx, p, wo.id)), docNo, runId }
    }))
  })

  app.post('/work-orders/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    return withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, idOf(req))
      if (wo.runs.length) throw conflict(`${wo.docNo} has production booked. Close it short instead.`)
      if (wo.status !== 'Not started') throw conflict(`${wo.docNo} is ${wo.status === 'Draft' ? 'a draft: delete it instead' : wo.status.toLowerCase()}.`)
      await tx.query(`UPDATE work_order SET status='Cancelled', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, wo.id])
      await audit(tx, p, 'cancel', 'work_order', wo.id, { status: wo.status }, { status: 'Cancelled' }, req.ip)
      return woOne(tx, p, wo.id)
    })
  })
  /** Nothing more is made on it: the order ends at what was made. */
  app.post('/work-orders/:id/close', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    return withCompany(db, p.companyId, async tx => {
      const wo = await lockWo(tx, p, idOf(req)), made = madeOn(wo)
      if (!LIVE.includes(wo.status)) throw conflict(`${wo.docNo} is ${wo.status.toLowerCase()}.`)
      if (made.isZero()) throw conflict('Nothing made yet: cancel it instead.')
      await tx.query(`UPDATE work_order SET status='Completed', qty=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, wo.id, made.toFixed(4)])
      await audit(tx, p, 'close', 'work_order', wo.id, { qty: D(wo.qty).toFixed(), status: wo.status }, { qty: made.toFixed(), status: 'Completed' }, req.ip)
      return woOne(tx, p, wo.id)
    })
  })

  // ---- subcontract orders
  app.get('/subcontract-orders', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'view')
    return withCompany(db, p.companyId, tx => scosOut(tx, p))
  })
  app.post('/subcontract-orders', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    const b = ScoIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const { bom, w, expected } = await checkSco(tx, p, b)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'SCO', b.date)
      await tx.query(`INSERT INTO subcontract_order (company_id, id, doc_no, doc_date, expected, supplier_id, bom_id, sku, qty, rate, wh, branch_id, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Draft',$13)`,
        [p.companyId, id, docNo, b.date, expected, b.supplierId, bom.id, bom.sku, b.qty.toFixed(4), b.rate.toFixed(4), w.id, w.branchId, p.userId])
      await audit(tx, p, 'create', 'subcontract_order', id, null, { docNo, sku: bom.sku, qty: b.qty.toFixed(), rate: b.rate.toFixed(2), supplierId: b.supplierId }, req.ip)
      return scoOne(tx, p, id)
    })
  })
  app.put('/subcontract-orders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    const b = ScoIn.extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, idOf(req))
      if (o.status !== 'Draft') throw conflict(`${o.docNo} is ${o.status.toLowerCase()}. Only a draft can be changed.`)
      if (o.version !== b.version) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
      const { bom, w, expected } = await checkSco(tx, p, { ...b, date: o.date })
      await tx.query('UPDATE subcontract_order SET expected=$3, supplier_id=$4, bom_id=$5, sku=$6, qty=$7, rate=$8, wh=$9, branch_id=$10, version=version+1 WHERE company_id=$1 AND id=$2',
        [p.companyId, o.id, expected, b.supplierId, bom.id, bom.sku, b.qty.toFixed(4), b.rate.toFixed(4), w.id, w.branchId])
      await audit(tx, p, 'update', 'subcontract_order', o.id, { sku: o.sku, qty: D(o.qty).toFixed(), rate: D(o.rate).toFixed(2), supplierId: o.supplierId }, { sku: bom.sku, qty: b.qty.toFixed(), rate: b.rate.toFixed(2), supplierId: b.supplierId }, req.ip)
      return scoOne(tx, p, o.id)
    })
  })
  app.post('/subcontract-orders/:id/submit', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'create')
    return withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, idOf(req))
      if (o.status !== 'Draft') throw conflict(`${o.docNo} is already submitted (${o.status.toLowerCase()}).`)
      await setSco(tx, p, o.id, 'To send')
      await audit(tx, p, 'submit', 'subcontract_order', o.id, { status: 'Draft' }, { status: 'To send' }, req.ip)
      return scoOne(tx, p, o.id)
    })
  })
  app.post('/subcontract-orders/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    return withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, idOf(req))
      if (o.sent.length) throw conflict(`Materials have gone to the subcontractor on ${o.docNo}. Receive what was made, or close it to take the rest back.`)
      if (o.status !== 'To send') throw conflict(`${o.docNo} is ${o.status === 'Draft' ? 'a draft: delete it instead' : o.status.toLowerCase()}.`)
      await setSco(tx, p, o.id, 'Cancelled')
      await audit(tx, p, 'cancel', 'subcontract_order', o.id, { status: o.status }, { status: 'Cancelled' }, req.ip)
      return scoOne(tx, p, o.id)
    })
  })
  app.post('/subcontract-orders/:id/send', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    const b = z.object({ date: docDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, idOf(req))
      if (o.status !== 'To send') throw conflict(o.status === 'Draft' ? `${o.docNo} is a draft. Submit it first.` : AWAY.includes(o.status) ? 'Every component has already been sent.' : `${o.docNo} is ${o.status.toLowerCase()}.`)
      const bom = (await readBoms(tx, p.companyId, [o.bomId]))[0]!, lines = toSend(o, bom), free = await freeStock(tx, p.companyId, lines.map(l => l.sku))
      const short = lines.filter(l => free(o.wh, l.sku).lt(l.qty))
      if (short.length) throw conflict(`Not enough in stock to send: ${short.map(s => `${s.sku} needs ${s.qty.toFixed()}, ${max0(free(o.wh, s.sku)).toFixed()} free`).join('; ')}. Buy or transfer them first.`)
      const from = await warehouse(tx, p.companyId, o.wh), sub = await subStore(tx, p, o.supplierId, o.branchId), docNo = await nextDocNo(tx, p.companyId, 'SCT', b.date)
      await moveBetween(tx, p, o, docNo, b.date, from, sub, lines)
      for (const l of lines) await tx.query('INSERT INTO subcontract_sent (company_id, subcontract_id, doc_no, doc_date, sku, qty) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, o.id, docNo, b.date, l.sku, l.qty.toFixed(4)])
      await tx.query(`UPDATE subcontract_order SET status='At subcontractor', sub_wh=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, o.id, sub.id])
      await audit(tx, p, 'send', 'subcontract_order', o.id, { status: o.status }, { status: 'At subcontractor', docNo, lines: lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, req.ip)
      return { ...(await scoOne(tx, p, o.id)), docNo }
    })
  })
  /** The finished goods come back: their components are used up there, and the goods arrive at materials plus their charge. */
  app.post('/subcontract-orders/:id/receive', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    const id = idOf(req)
    const b = z.object({ qty: dec('Quantity', 4, { missing: 'Enter the quantity received.' }), date: docDate, ...Made }).parse(req.body)
    return orHold(app, req, { docType: 'stock_entry', path: `/subcontract-orders/${id}/receive`, payload: req.body, text: 'Finished goods from a subcontractor',
      shown: async tx => (await tx.query<{ sku: string }>('SELECT sku FROM subcontract_order WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows.map(r => ({ sku: r.sku, qty: b.qty.toFixed() })) }, () => withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, id)
      if (o.status === 'Draft' || o.status === 'To send') throw conflict('Send the materials first.')
      if (!AWAY.includes(o.status)) throw conflict(`${o.docNo} is ${o.status.toLowerCase()}.`)
      const got = gotOn(o), left = D(o.qty).minus(got)
      if (b.qty.gt(left)) throw conflict(`Only ${left.toFixed()} left to receive on ${o.docNo}.`)
      const bom = (await readBoms(tx, p.companyId, [o.bomId]))[0]!, w = await warehouse(tx, p.companyId, o.wh)
      const recId = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'SCR', b.date), service = r2(b.qty.mul(o.rate))
      const r = await postMake(tx, p, { type: 'SCO', id: o.id, no: docNo, date: b.date, from: { id: o.subWh!, name: `the store of ${o.supplierName}` }, to: w, sku: o.sku, qty: b.qty, used: needNext(bom, got, b.qty), added: service,
        credit: { purpose: 'grni', partyId: o.supplierId }, batches: b.batches, partyId: o.supplierId, narration: `${docNo}: ${b.qty.toFixed()} × ${o.sku} made by ${o.supplierName} on ${o.docNo}` })
      await tx.query('INSERT INTO subcontract_receipt (company_id, id, doc_no, subcontract_id, doc_date, sku, qty, material, service, unit_cost, used, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [p.companyId, recId, docNo, o.id, b.date, o.sku, b.qty.toFixed(4), r.material.toFixed(2), service.toFixed(2), r.unitCost.toFixed(4), r.used, p.userId])
      gatePosting(tx, p, 'stock_entry', recId)
      const status = b.qty.eq(left) ? 'Received' : 'Partly received'
      await setSco(tx, p, o.id, status)
      await audit(tx, p, 'receive', 'subcontract_order', o.id, { status: o.status }, { status, docNo, qty: b.qty.toFixed() }, req.ip)
      return { ...(await scoOne(tx, p, o.id)), docNo }
    }))
  })
  /** Nothing more comes from them: the materials they did not use come back to our store. */
  app.post('/subcontract-orders/:id/close', async req => {
    const p = me(req)
    requirePerm(p, 'manufacturing', 'post')
    const b = z.object({ date: docDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, idOf(req))
      if (!AWAY.includes(o.status)) throw conflict(`${o.docNo} is ${o.status.toLowerCase()}.`)
      const bom = (await readBoms(tx, p.companyId, [o.bomId]))[0]!, got = gotOn(o), w = await warehouse(tx, p.companyId, o.wh)
      const back = needFor(bom, got).map(n => ({ sku: n.sku, qty: sentOf(o, n.sku).minus(n.qty) })).filter(l => l.qty.gt(0))
      const docNo = await nextDocNo(tx, p.companyId, 'SCT', b.date), status = got.isZero() ? 'Cancelled' : 'Received'
      await moveBetween(tx, p, o, docNo, b.date, { id: o.subWh!, name: `the store of ${o.supplierName}` }, w, back)
      await tx.query('UPDATE subcontract_order SET status=$3, qty=$4, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, o.id, status, got.isZero() ? o.qty : got.toFixed(4)])
      await audit(tx, p, 'close', 'subcontract_order', o.id, { status: o.status, qty: D(o.qty).toFixed() }, { status, qty: got.toFixed(), docNo, back: back.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, req.ip)
      return { ...(await scoOne(tx, p, o.id)), docNo }
    })
  })
  /** Their invoice, for the work received and not billed yet. */
  app.post('/subcontract-orders/:id/bill', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    if (!can(p, 'manufacturing', 'view')) throw forbidden('Your role cannot see subcontract orders.')
    const id = idOf(req)
    const b = z.object({ supplierInvoiceNo: z.string({ error: "Enter the subcontractor's invoice number." }).trim().min(1, "Enter the subcontractor's invoice number.").max(60), date: docDate }).parse(req.body)
    return orHold(app, req, { docType: 'bill', path: `/subcontract-orders/${id}/bill`, payload: req.body, text: "A subcontractor's bill" }, () => withCompany(db, p.companyId, async tx => {
      const o = await lockSco(tx, p, id), open = o.receipts.filter(r => !r.billId)
      if (!open.length) throw conflict('Everything received is already billed.')
      const bill = await postWorkBill(tx, p, { supplierId: o.supplierId, supplierInvoiceNo: b.supplierInvoiceNo, date: b.date, branchId: o.branchId, notes: `${o.docNo} subcontracting`,
        lines: open.map(r => ({ description: `${r.docNo}: work on ${D(r.qty).toFixed()} × ${o.sku} (${o.docNo})`, qty: D(r.qty), unitPrice: D(o.rate), net: D(r.service) })) }, req.ip)
      await tx.query('UPDATE subcontract_receipt SET bill_id=$3 WHERE company_id=$1 AND id = ANY($2)', [p.companyId, open.map(r => r.id), bill.id])
      await audit(tx, p, 'bill', 'subcontract_order', o.id, null, { bill: bill.docNo, total: bill.total }, req.ip)
      return { ...(await scoOne(tx, p, o.id)), bill }
    }))
  })
}
