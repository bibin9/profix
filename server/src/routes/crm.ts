import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { cq, withCompany, type Tx } from '../db.js'
import { can, forbidden, badRequest, notFound, conflict, requireBranch, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { D } from '../money.js'
import { FxIn, fxCols, requireAllowedCurrency } from '../fx.js'
import { logStage } from './dealtools.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import * as proc from '../process/engine.js'
import { afterDraftSave, branchOfWh } from '../draftSwitch.js'
import { saleUnitOf, type SaleUnit } from './sales.js'
import { branchFor, branchOfStore, crmSql, crmVisible, ownerFor, requireStage, stagesOf } from '../crmAccess.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const num = (label: string) => z.union([z.string(), z.number()]).transform(v => String(v).trim()).refine(v => /^\d+(\.\d{1,4})?$/.test(v), `${label}: a number of zero or more`)
const Line = z.object({ sku: z.string().trim().toUpperCase().min(1), qty: num('Quantity'), unitPrice: num('Price').default('0'),
  // UAT 14 Dec: the unit the line was entered in (CTN), or mixed units (2 CTN 10 PKT); quantity and price stay in the stock unit
  uom: z.string().trim().toUpperCase().max(20).optional(), mix: z.boolean().optional(),
  /** the line's own description; blank: the item master's */ description: LineDesc })
export const SOURCES = ['Phone', 'Email', 'WhatsApp', 'Walk-in', 'Website', 'Tender', 'Portal'] as const
// BRD 20 Dec (BR-104): draft true saves the enquiry as a draft; left out it is Open at once, as before
const EnqIn = z.object({ customerId: z.string().min(1), source: z.enum(SOURCES).default('Phone'), subject: z.string().trim().max(200), owner: z.string().trim().max(80).default(''),
  // CRM stage 0: the owner as a user, and the branch it belongs to (left out: the store's, or the owner's)
  ownerId: z.string().nullish(), branchId: z.string().nullish(),
  wh: z.string().nullish(), date: dateStr.optional(), /** the campaign it answers; left out on a change, the one it has stays */ campaignId: z.string().max(60).nullish(), lines: z.array(Line).max(200).default([]), draft: z.boolean().default(false) })
/** A stage of the company's own pipeline, Won or Lost (checked against the pipeline when used). */
const StageKey = z.string().trim().min(1).max(40)

const salesView = (p: Principal) => { if (!can(p, 'sales', 'view') && !can(p, 'crm', 'view')) throw forbidden('Your role cannot see enquiries.') }
const crmView = (p: Principal) => { if (!can(p, 'crm', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see the pipeline.') }

/** A customer or lead to record an enquiry or deal for. */
async function partyFor(tx: Tx, companyId: string, id: string) {
  const c = (await tx.query<{ id: string; active: boolean; stage: string | null }>(`SELECT id, active, stage FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [companyId, id])).rows[0]
  if (!c || !c.active) throw badRequest('Choose a customer or lead.')
  return c
}
async function storeFor(tx: Tx, p: Principal, wh: string | null | undefined) {
  if (!wh) return null
  const w = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, wh])).rows[0]
  if (!w) throw badRequest('Choose one of the stores.')
  requireBranch(p, w.branch_id)
  return w.id
}
/** The campaign an enquiry answers. */
async function campaignFor(tx: Tx, companyId: string, id: string | null | undefined) {
  if (!id) return null
  if (!(await tx.query('SELECT 1 FROM crm_campaign WHERE company_id=$1 AND id=$2', [companyId, id])).rowCount) throw badRequest('Choose one of the campaigns.')
  return id
}
async function cleanLines(tx: Tx, companyId: string, lines: z.infer<typeof Line>[], needPrice: boolean) {
  const out: { sku: string; qty: string; price: string; unit: SaleUnit; description: string }[] = []
  for (const l of lines) {
    if (D(l.qty).lte(0)) continue
    const it = (await tx.query<{ sku: string; active: boolean; sale_price: string }>('SELECT sku, active, sale_price FROM item WHERE company_id=$1 AND sku=$2', [companyId, l.sku])).rows[0]
    if (!it || !it.active) throw badRequest(`Item ${l.sku} is not on the item list.`)
    const price = D(l.unitPrice).gt(0) ? D(l.unitPrice) : D(it.sale_price)
    if (needPrice && !price.gt(0)) throw badRequest(`Enter a price for ${l.sku}.`)
    out.push({ sku: it.sku, qty: D(l.qty).toFixed(4), price: price.toFixed(4), unit: await saleUnitOf(tx, companyId, it.sku, l), description: l.description })
  }
  return out
}

/** Enquiries (sales) and pipeline deals (CRM), as the demo keeps them: recorded, quoted or lost; moved through stages, won or lost. */
export async function crmRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/enquiries', async req => {
    const p = me(req)
    salesView(p)
    return (await cq(db, p.companyId,
      `SELECT e.id, e.doc_no AS "docNo", e.doc_date AS date, e.customer_id AS "customerId", e.source, e.subject, e.owner, e.owner_id AS "ownerId", e.branch_id AS "branchId", e.wh, e.status, e.quote_id AS "quoteId", e.lost_reason AS "lostReason", e.campaign_id AS "campaignId",
              COALESCE((SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty, 'unitPrice', l.unit_price, 'uom', l.uom, 'uomFactor', l.uom_factor, 'uomMix', l.uom_mix, 'description', l.description) ORDER BY l.line_no) FROM enquiry_line l WHERE l.company_id=e.company_id AND l.enquiry_id=e.id), '[]'::json) AS lines
         FROM enquiry e WHERE e.company_id=$1${crmSql(p, 'e', 'enquiry')} ORDER BY e.doc_date DESC, e.doc_no DESC`, [p.companyId])).rows
  })

  app.post('/enquiries', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot record enquiries.')
    const b = EnqIn.parse(req.body)
    if (!b.subject) throw badRequest('Say briefly what the customer is asking for.')
    const saved = await withCompany(db, p.companyId, async tx => {
      await partyFor(tx, p.companyId, b.customerId)
      const wh = await storeFor(tx, p, b.wh)
      await proc.requireStep(tx, p, 'sales', 'enquiry', wh ? (await tx.query<{ b: string }>('SELECT branch_id AS b FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, wh])).rows[0]?.b ?? null : null)
      const lines = await cleanLines(tx, p.companyId, b.lines, false)
      const owner = await ownerFor(tx, p, b)
      const branchId = await branchFor(tx, p, { branchId: b.branchId, whBranch: await branchOfStore(tx, p.companyId, wh), ownerId: owner.id })
      const campaignId = await campaignFor(tx, p.companyId, b.campaignId)
      const date = b.date ?? today()
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'ENQ', date)
      await tx.query(`INSERT INTO enquiry (company_id, id, doc_no, doc_date, customer_id, source, subject, owner, wh, created_by, status, owner_id, branch_id, campaign_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, date, b.customerId, b.source, b.subject, owner.name, wh, p.userId, b.draft ? 'Draft' : 'Open', owner.id, branchId, campaignId])
      let n = 0
      for (const l of lines) await tx.query('INSERT INTO enquiry_line (company_id, enquiry_id, line_no, sku, qty, unit_price, uom, uom_factor, uom_mix, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.companyId, id, ++n, l.sku, l.qty, l.price, l.unit.uom, l.unit.factor.toFixed(6), l.unit.mix, l.description])
      await audit(tx, p, 'create', 'enquiry', id, null, { docNo, ...b }, req.ip)
      return { id, docNo, wh }
    })
    const { wh, ...out } = saved
    return !b.draft ? out : afterDraftSave(app, req, { flow: 'sales', step: 'enquiry', branchId: await branchOfWh(db, p.companyId, wh), saved: out, submit: `/api/enquiries/${out.id}/submit` })
  })

  const enquiry = async (tx: Tx, p: Principal, id: string) => {
    const companyId = p.companyId
    const e = (await tx.query<{ id: string; doc_no: string; status: string; quote_id: string | null; customer_id: string; owner: string; owner_id: string | null; branch_id: string | null }>('SELECT id, doc_no, status, quote_id, customer_id, owner, owner_id, branch_id FROM enquiry WHERE company_id=$1 AND id=$2 FOR UPDATE', [companyId, id])).rows[0]
    if (!e || !(await crmVisible(tx, p, 'enquiry', id))) throw notFound('Enquiry')
    return e
  }

  /** BRD 20 Dec (BR-104, BR-105): change an enquiry that is a draft, or open and not quoted yet. The customer stays. */
  app.put('/enquiries/:id', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot change enquiries.')
    const b = EnqIn.omit({ draft: true }).parse(req.body)
    if (!b.subject) throw badRequest('Say briefly what the customer is asking for.')
    return withCompany(db, p.companyId, async tx => {
      const e = await enquiry(tx, p, (req.params as { id: string }).id)
      if (!['Draft', 'Open'].includes(e.status) || e.quote_id) throw conflict(`${e.doc_no} is ${e.quote_id ? 'quoted' : e.status.toLowerCase()} and cannot be changed.`)
      if (b.customerId !== e.customer_id) throw badRequest('The customer of an enquiry cannot be changed. Record a new enquiry for the other customer.')
      const wh = await storeFor(tx, p, b.wh)
      const lines = await cleanLines(tx, p.companyId, b.lines, false)
      const owner = await ownerFor(tx, p, b, { id: e.owner_id, name: e.owner })
      const branchId = await branchFor(tx, p, { branchId: b.branchId, whBranch: await branchOfStore(tx, p.companyId, wh), ownerId: owner.id }, { branchId: e.branch_id })
      const before = (await tx.query<{ campaignId: string | null }>('SELECT source, subject, owner, wh, branch_id AS "branchId", campaign_id AS "campaignId" FROM enquiry WHERE company_id=$1 AND id=$2', [p.companyId, e.id])).rows[0]!
      const campaignId = b.campaignId === undefined ? before.campaignId : await campaignFor(tx, p.companyId, b.campaignId)
      await tx.query('UPDATE enquiry SET source=$3, subject=$4, owner=$5, wh=$6, owner_id=$7, branch_id=$8, campaign_id=$9 WHERE company_id=$1 AND id=$2', [p.companyId, e.id, b.source, b.subject, owner.name, wh, owner.id, branchId, campaignId])
      await tx.query('DELETE FROM enquiry_line WHERE company_id=$1 AND enquiry_id=$2', [p.companyId, e.id])
      let n = 0
      for (const l of lines) await tx.query('INSERT INTO enquiry_line (company_id, enquiry_id, line_no, sku, qty, unit_price, uom, uom_factor, uom_mix, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.companyId, e.id, ++n, l.sku, l.qty, l.price, l.unit.uom, l.unit.factor.toFixed(6), l.unit.mix, l.description])
      await audit(tx, p, 'update', 'enquiry', e.id, before, { source: b.source, subject: b.subject, owner: owner.name, wh, branchId, campaignId, lines: b.lines.length }, req.ip)
      return { id: e.id, docNo: e.doc_no }
    })
  })
  /** A draft enquiry is submitted: it is Open, ready to be quoted. */
  app.post('/enquiries/:id/submit', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot record enquiries.')
    return withCompany(db, p.companyId, async tx => {
      const e = await enquiry(tx, p, (req.params as { id: string }).id)
      if (e.status !== 'Draft') throw conflict(`${e.doc_no} is already ${e.status.toLowerCase()}.`)
      await tx.query(`UPDATE enquiry SET status='Open' WHERE company_id=$1 AND id=$2`, [p.companyId, e.id])
      await audit(tx, p, 'submit', 'enquiry', e.id, { status: 'Draft' }, { status: 'Open' }, req.ip)
      return { id: e.id, docNo: e.doc_no }
    })
  })

  app.post('/enquiries/:id/lose', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot close enquiries.')
    const b = z.object({ reason: z.string().trim().max(200).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await enquiry(tx, p, (req.params as { id: string }).id)
      if (e.quote_id) throw conflict(`${e.doc_no} has been quoted. Decline the quotation instead.`)
      if (e.status !== 'Open') throw conflict(`${e.doc_no} is already ${e.status.toLowerCase()}.`)
      await tx.query(`UPDATE enquiry SET status='Lost', lost_reason=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, e.id, b.reason || 'No reason given'])
      await audit(tx, p, 'lose', 'enquiry', e.id, { status: e.status }, { status: 'Lost', reason: b.reason }, req.ip)
      return { ok: true }
    })
  })

  /** The quotation made from an enquiry: the enquiry is then quoted, and cannot be quoted twice. */
  app.post('/enquiries/:id/quoted', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot quote.')
    const b = z.object({ quoteId: z.string().min(1) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = await enquiry(tx, p, (req.params as { id: string }).id)
      if (e.quote_id) throw conflict(`${e.doc_no} already has a quotation. A duplicate quotation was blocked.`)
      if (e.status === 'Lost') throw conflict(`${e.doc_no} is closed as lost.`)
      if (e.status === 'Draft') throw conflict(`${e.doc_no} is a draft. Submit it first.`)
      const q = (await tx.query<{ customer_id: string }>('SELECT customer_id FROM quotation WHERE company_id=$1 AND id=$2', [p.companyId, b.quoteId])).rows[0]
      if (!q || q.customer_id !== e.customer_id) throw badRequest('That quotation is not for this enquiry\'s customer.')
      await tx.query(`UPDATE enquiry SET status='Quoted', quote_id=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, e.id, b.quoteId])
      await audit(tx, p, 'quote', 'enquiry', e.id, null, { quoteId: b.quoteId }, req.ip)
      return { ok: true }
    })
  })

  app.get('/deals', async req => {
    const p = me(req)
    crmView(p)
    return (await cq(db, p.companyId,
      `SELECT d.id, d.doc_no AS "docNo", d.title, d.customer_id AS "customerId", d.owner, d.owner_id AS "ownerId", d.branch_id AS "branchId", d.stage, d.created, d.expected_close AS "expectedClose", d.wh, d.amount, d.source,
              d.lost_reason AS "lostReason", d.next_step AS "nextStep", d.so_id AS "soId", d.quote_id AS "quoteId", d.currency, d.fx_rate AS "fxRate", d.competitor, d.contact_id AS "contactId", d.version,
              COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM deal_member m WHERE m.company_id=d.company_id AND m.deal_id=d.id), '{}') AS members,
              GREATEST(d.created, d.updated_on, (SELECT max(h.at_date) FROM deal_stage_log h WHERE h.company_id=d.company_id AND h.deal_id=d.id),
                (SELECT max(a.created) FROM crm_activity a WHERE a.company_id=d.company_id AND a.rel_kind='deal' AND a.rel_id=d.id),
                (SELECT max(a.done_on) FROM crm_activity a WHERE a.company_id=d.company_id AND a.rel_kind='deal' AND a.rel_id=d.id)) AS "lastTouch",
              COALESCE((SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty, 'unitPrice', l.unit_price, 'uom', l.uom, 'uomFactor', l.uom_factor, 'uomMix', l.uom_mix, 'description', l.description) ORDER BY l.line_no) FROM deal_line l WHERE l.company_id=d.company_id AND l.deal_id=d.id), '[]'::json) AS lines,
              COALESCE((SELECT json_agg(json_build_object('date', h.at_date, 'stage', h.stage) ORDER BY h.seq) FROM deal_stage_log h WHERE h.company_id=d.company_id AND h.deal_id=d.id), '[]'::json) AS history
         FROM deal d WHERE d.company_id=$1${crmSql(p, 'd', 'deal')} ORDER BY d.created DESC, d.doc_no DESC`, [p.companyId])).rows
  })

  const DealIn = z.object({ title: z.string().trim().max(200), customerId: z.string().min(1), owner: z.string().trim().max(80).default(''), ownerId: z.string().nullish(), branchId: z.string().nullish(), stage: StageKey.optional(),
    expectedClose: dateStr, wh: z.string().nullish(), amount: num('Estimated amount').optional(), source: z.string().trim().max(60).default(''), nextStep: z.string().trim().max(200).default(''),
    date: dateStr.optional(), lines: z.array(Line).max(200).default([]),
    // CRM stage 1: the currency the customer is quoted in (amounts stay in the company's own), who else is bidding, the contact, and who works on it with the owner
    fx: FxIn, competitor: z.string().trim().max(120).default(''), contactId: z.string().nullish(), members: z.array(z.string().min(1)).max(50).optional() })
  /** What both a new and a changed deal are checked for. */
  const dealBody = async (tx: Tx, p: Principal, b: z.infer<typeof DealIn>, kept?: string | null) => {
    const wh = await storeFor(tx, p, b.wh)
    const lines = await cleanLines(tx, p.companyId, b.lines, true)
    const amount = b.amount && D(b.amount).gt(0) ? D(b.amount).toFixed(2) : null
    if (!lines.length && !amount) throw badRequest('Add item lines or an estimated amount.')
    const [currency, rate] = await fxCols(tx, p.companyId, b.fx)
    await requireAllowedCurrency(tx, p.companyId, b.customerId, currency, kept)
    if (b.contactId && !(await tx.query('SELECT 1 FROM crm_contact WHERE company_id=$1 AND id=$2 AND party_id IN ($3, (SELECT merged_into FROM party WHERE company_id=$1 AND id=$3))', [p.companyId, b.contactId, b.customerId])).rowCount) throw badRequest('Choose a contact of the deal\'s customer.')
    return { wh, lines, amount: lines.length ? null : amount, currency, rate, contactId: b.contactId || null }
  }
  const saveDealLines = async (tx: Tx, p: Principal, id: string, lines: Awaited<ReturnType<typeof cleanLines>>) => {
    let n = 0
    for (const l of lines) await tx.query('INSERT INTO deal_line (company_id, deal_id, line_no, sku, qty, unit_price, uom, uom_factor, uom_mix, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.companyId, id, ++n, l.sku, l.qty, l.price, l.unit.uom, l.unit.factor.toFixed(6), l.unit.mix, l.description])
  }
  /** Who works on the deal beside its owner: active users, whoever may see them. Someone already on it may stay. */
  const saveMembers = async (tx: Tx, p: Principal, id: string, members: string[], ownerId: string | null) => {
    const was = (await tx.query<{ user_id: string }>('SELECT user_id FROM deal_member WHERE company_id=$1 AND deal_id=$2', [p.companyId, id])).rows.map(r => r.user_id)
    const want = [...new Set(members)].filter(u => u !== ownerId)
    const add = want.filter(u => !was.includes(u))
    if (add.length && (await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND active AND id = ANY($2)', [p.companyId, add])).rowCount !== add.length) throw badRequest('Choose the people working on the deal from the list of users.')
    await tx.query('DELETE FROM deal_member WHERE company_id=$1 AND deal_id=$2 AND NOT (user_id = ANY($3))', [p.companyId, id, want])
    for (const u of add) await tx.query('INSERT INTO deal_member (company_id, deal_id, user_id) VALUES ($1,$2,$3)', [p.companyId, id, u])
  }

  app.post('/deals', async req => {
    const p = me(req)
    if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot add deals.')
    const b = DealIn.parse(req.body)
    if (!b.title) throw badRequest('Give the deal a short title.')
    if (b.stage === 'Won' || b.stage === 'Lost') throw badRequest('A new deal starts open.')
    return withCompany(db, p.companyId, async tx => {
      const c = await partyFor(tx, p.companyId, b.customerId)
      const stage = b.stage ?? (await stagesOf(tx, p.companyId)).find(s => s.active)!.key, { first } = await requireStage(tx, p.companyId, stage)
      const x = await dealBody(tx, p, b)
      const owner = await ownerFor(tx, p, b)
      const branchId = await branchFor(tx, p, { branchId: b.branchId, whBranch: await branchOfStore(tx, p.companyId, x.wh), ownerId: owner.id })
      const date = b.date ?? today()
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'DEAL', date)
      await tx.query(`INSERT INTO deal (company_id, id, doc_no, title, customer_id, owner, stage, created, expected_close, wh, amount, source, next_step, created_by, owner_id, branch_id, currency, fx_rate, competitor, contact_id)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [p.companyId, id, docNo, b.title, b.customerId, owner.name, stage, date, b.expectedClose, x.wh, x.amount, b.source, b.nextStep, p.userId, owner.id, branchId, x.currency, x.rate, b.competitor, x.contactId])
      await saveDealLines(tx, p, id, x.lines)
      if (b.members) await saveMembers(tx, p, id, b.members, owner.id)
      await tx.query('INSERT INTO deal_stage_log VALUES ($1,$2,1,$3,$4,$5)', [p.companyId, id, date, stage, p.userId])
      if (c.stage === 'Lead' && !first) await tx.query(`UPDATE party SET stage='Qualified' WHERE company_id=$1 AND id=$2`, [p.companyId, c.id])
      await audit(tx, p, 'create', 'deal', id, null, { docNo, ...b }, req.ip)
      return { id, docNo }
    })
  })

  /** Change a deal that is not closed by a sales order. The customer stays; the stage has its own step. */
  app.put('/deals/:id', async req => {
    const p = me(req)
    if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change deals.')
    const b = DealIn.omit({ stage: true, date: true }).extend({ version: z.number().int().positive() }).parse(req.body)
    if (!b.title) throw badRequest('Give the deal a short title.')
    return withCompany(db, p.companyId, async tx => {
      const id = (req.params as { id: string }).id
      const d = (await tx.query<{ doc_no: string; so_id: string | null; customer_id: string; contact_id: string | null; owner: string; owner_id: string | null; branch_id: string | null; wh: string | null; currency: string | null; version: number }>(
        'SELECT doc_no, so_id, customer_id, contact_id, owner, owner_id, branch_id, wh, currency, version FROM deal WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!d || !(await crmVisible(tx, p, 'deal', id))) throw notFound('Deal')
      if (d.so_id) throw conflict(`${d.doc_no} is already converted to a sales order and is closed.`)
      if (d.version !== b.version) throw conflict('Someone else changed this deal after you opened it. Reload and try again.')
      if (b.customerId !== d.customer_id) throw badRequest('The customer of a deal cannot be changed. Add a new deal for the other customer.')
      // a colleague helping from another branch may save the deal without having its store
      const sameStore = !!b.wh && b.wh === d.wh
      const x = await dealBody(tx, p, sameStore ? { ...b, wh: null } : b, d.currency), wh = sameStore ? d.wh : x.wh
      const owner = await ownerFor(tx, p, b, { id: d.owner_id, name: d.owner })
      const branchId = await branchFor(tx, p, { branchId: b.branchId, whBranch: await branchOfStore(tx, p.companyId, wh), ownerId: owner.id }, { branchId: d.branch_id })
      const read = async () => (await tx.query(`SELECT title, owner, branch_id AS "branchId", expected_close AS "expectedClose", wh, amount, source, next_step AS "nextStep", currency, fx_rate AS "fxRate", competitor, contact_id AS "contactId",
          (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty, 'unitPrice', l.unit_price, 'description', l.description) ORDER BY l.line_no) FROM deal_line l WHERE l.company_id=$1 AND l.deal_id=$2) AS lines,
          (SELECT array_agg(u.name ORDER BY u.name) FROM deal_member m JOIN app_user u ON u.company_id=m.company_id AND u.id=m.user_id WHERE m.company_id=$1 AND m.deal_id=$2) AS "workingWith" FROM deal WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      const before = await read()
      await tx.query(`UPDATE deal SET title=$3, owner=$4, owner_id=$5, branch_id=$6, expected_close=$7, wh=$8, amount=$9, source=$10, next_step=$11, currency=$12, fx_rate=$13, competitor=$14, contact_id=$15, updated_on=$16, version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, b.title, owner.name, owner.id, branchId, b.expectedClose, wh, x.amount, b.source, b.nextStep, x.currency, x.rate, b.competitor, x.contactId, today()])
      await tx.query('DELETE FROM deal_line WHERE company_id=$1 AND deal_id=$2', [p.companyId, id])
      await saveDealLines(tx, p, id, x.lines)
      if (b.members) await saveMembers(tx, p, id, b.members, owner.id)
      await audit(tx, p, 'update', 'deal', id, before, await read(), req.ip)
      return { id, docNo: d.doc_no }
    })
  })

  /** Move a deal to another stage; Won with a sales order made from it closes it (the customer becomes a customer). */
  app.post('/deals/:id/stage', async req => {
    const p = me(req)
    if (!can(p, 'crm', 'post')) throw forbidden('Your role cannot move deals.')
    const b = z.object({ stage: StageKey, reason: z.string().trim().max(200).default(''), soId: z.string().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = (await tx.query<{ id: string; doc_no: string; stage: string; so_id: string | null; customer_id: string }>('SELECT id, doc_no, stage, so_id, customer_id FROM deal WHERE company_id=$1 AND id=$2 FOR UPDATE',
        [p.companyId, (req.params as { id: string }).id])).rows[0]
      if (!d || !(await crmVisible(tx, p, 'deal', d.id))) throw notFound('Deal')
      if (d.so_id) throw conflict(`${d.doc_no} is already converted to a sales order and is closed.`)
      if (b.soId) {
        if (b.stage !== 'Won') throw badRequest('Only a won deal becomes a sales order.')
        const so = (await tx.query<{ customer_id: string }>('SELECT customer_id FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, b.soId])).rows[0]
        if (!so || so.customer_id !== d.customer_id) throw badRequest('That sales order is not for this deal\'s customer.')
      }
      if (d.stage === b.stage && !b.soId) return { ok: true }
      const { first } = await requireStage(tx, p.companyId, b.stage)
      if (d.stage !== b.stage) await logStage(tx, p, d.id, b.stage)
      await tx.query('UPDATE deal SET stage=$3, lost_reason=$4, so_id=COALESCE($5, so_id), version=version+1 WHERE company_id=$1 AND id=$2',
        [p.companyId, d.id, b.stage, b.stage === 'Lost' ? (b.reason || 'No reason given') : null, b.soId ?? null])
      if (b.soId) await tx.query(`UPDATE party SET stage='Customer' WHERE company_id=$1 AND id=$2`, [p.companyId, d.customer_id])
      else if (b.stage !== 'Lost' && !first) await tx.query(`UPDATE party SET stage='Qualified' WHERE company_id=$1 AND id=$2 AND stage='Lead'`, [p.companyId, d.customer_id])
      await audit(tx, p, 'stage', 'deal', d.id, { stage: d.stage }, { stage: b.stage, soId: b.soId, reason: b.reason }, req.ip)
      return { ok: true }
    })
  })
}
