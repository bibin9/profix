import { createHash, randomUUID } from 'node:crypto'
import type { Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, HttpError, badRequest, conflict, forbidden, notFound, type Principal, type Perms } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D } from '../money.js'
import { CATALOG, GATES, DOC_TYPES, defaultDef, applyOverride, canonical, type Def, type Override, type Flow, type DocType, type Cond, type ApprovalRule, type Level, type EventId, type StepMode } from './model.js'

/* Process Setup engine: the one service that decides what a company's setup allows on a document.

   - The setup of a company is read once and kept for a few seconds (and dropped the moment a setup is published).
   - A company that has set nothing is "plain": every function here returns at once and the flows work exactly as
     they did before Process Setup. That is the whole of the "default template changes nothing" guarantee.
   - A document started under a setup keeps a snapshot of it (process_snapshot_id); a later change does not move it. */

interface Tpl { flow: Flow; scope: 'company' | 'branch' | 'department'; branchId: string | null; department: string | null; versionId: string; versionNo: number; def: Override }
export interface Ctx { plain: boolean; tpls: Tpl[]; hasDept: boolean; at: number }

const TTL_MS = 5_000
const cache = new Map<string, Ctx>()
const snapCache = new Map<string, Def>()
const key = (tx: Tx, companyId: string) => `${(tx as unknown as { database?: string }).database ?? ''}:${(tx as unknown as { port?: number }).port ?? ''}:${companyId}`
/** Forget the setup kept for a company (after publishing, or in tests). */
export function forget(tx: Tx, companyId: string) { cache.delete(key(tx, companyId)) }

export async function loadCtx(tx: Tx, companyId: string): Promise<Ctx> {
  const k = key(tx, companyId)
  const hit = cache.get(k)
  if (hit && Date.now() - hit.at < TTL_MS) return hit
  const r = await tx.query<{ flow: Flow; scope_kind: Tpl['scope']; branch_id: string | null; department: string | null; id: string; version_no: number; definition: Override; snaps: boolean }>(
    `SELECT t.flow, t.scope_kind, t.branch_id, t.department, v.id, v.version_no, v.definition,
            EXISTS (SELECT 1 FROM process_snapshot s WHERE s.company_id = t.company_id) AS snaps
       FROM process_template t JOIN process_version v ON v.company_id=t.company_id AND v.template_id=t.id AND v.status='published'
      WHERE t.company_id=$1`, [companyId])
  const tpls = r.rows.map(x => ({ flow: x.flow, scope: x.scope_kind, branchId: x.branch_id, department: x.department, versionId: x.id, versionNo: x.version_no, def: x.definition ?? {} }))
  const ctx: Ctx = {
    tpls, at: Date.now(), hasDept: tpls.some(t => t.scope === 'department'),
    plain: !r.rows.some(x => x.snaps) && tpls.every(t => !Object.keys(t.def).length),
  }
  cache.set(k, ctx)
  return ctx
}

/** The setup in force for a flow at a branch (and department): the default, then company, branch and department settings laid over it. */
export function effective(ctx: Ctx, flow: Flow, branchId: string | null, department: string | null): { def: Def; sources: { scope: string; versionId: string; versionNo: number }[] } {
  let def = defaultDef(flow)
  const sources: { scope: string; versionId: string; versionNo: number }[] = []
  const lay = (t: Tpl | undefined) => { if (t) { def = applyOverride(def, t.def); sources.push({ scope: t.scope === 'company' ? 'company' : t.scope === 'branch' ? `branch:${t.branchId}` : `department:${t.department}`, versionId: t.versionId, versionNo: t.versionNo }) } }
  lay(ctx.tpls.find(t => t.flow === flow && t.scope === 'company'))
  if (branchId) lay(ctx.tpls.find(t => t.flow === flow && t.scope === 'branch' && t.branchId === branchId))
  if (department) lay(ctx.tpls.find(t => t.flow === flow && t.scope === 'department' && t.department?.toLowerCase() === department.toLowerCase()))
  return { def, sources }
}

async function departmentOf(tx: Tx, ctx: Ctx, companyId: string, userId: string | null): Promise<string | null> {
  if (!ctx.hasDept || !userId) return null
  return (await tx.query<{ department: string }>('SELECT department FROM app_user WHERE company_id=$1 AND id=$2', [companyId, userId])).rows[0]?.department || null
}

/** The setup that applies now to a new document raised by this user at this branch. */
export async function currentDef(tx: Tx, p: Pick<Principal, 'companyId' | 'userId'>, flow: Flow, branchId: string | null): Promise<Def | null> {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return null
  return effective(ctx, flow, branchId, await departmentOf(tx, ctx, p.companyId, p.userId)).def
}

async function snapshotDef(tx: Tx, companyId: string, flow: Flow, snapshotId: string | null): Promise<Def> {
  if (!snapshotId) return defaultDef(flow)
  const k = `${key(tx, companyId)}:${snapshotId}`
  const hit = snapCache.get(k)
  if (hit) return hit
  const r = (await tx.query<{ definition: Def }>('SELECT definition FROM process_snapshot WHERE company_id=$1 AND id=$2', [companyId, snapshotId])).rows[0]
  const def = r ? r.definition : defaultDef(flow)
  if (snapCache.size > 500) snapCache.clear()
  snapCache.set(k, def)
  return def
}

/**
 * Keep, on a new document, the setup it starts under. `inherit` carries the snapshot of the document it was made
 * from (a sales order from a quotation), so the whole chain follows one version. Under the default nothing is stored.
 */
export async function pin(tx: Tx, p: Principal, docType: DocType, id: string, branchId: string, inherit?: { snapshotId: string | null }) {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return
  const g = GATES[docType]
  if (inherit) {
    if (inherit.snapshotId) await tx.query(`UPDATE ${g.table} SET process_snapshot_id=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, inherit.snapshotId])
    return
  }
  const { def, sources } = effective(ctx, g.flow, branchId, await departmentOf(tx, ctx, p.companyId, p.userId))
  const text = canonical(def)
  if (text === canonical(defaultDef(g.flow))) return
  const hash = createHash('sha256').update(text).digest('hex').slice(0, 32)
  const sid = randomUUID()
  const r = await tx.query<{ id: string }>(
    `INSERT INTO process_snapshot (company_id, id, flow, hash, definition, sources) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (company_id, flow, hash) DO NOTHING RETURNING id`, [p.companyId, sid, g.flow, hash, JSON.stringify(def), JSON.stringify(sources)])
  const snapshotId = r.rows[0]?.id ?? (await tx.query<{ id: string }>('SELECT id FROM process_snapshot WHERE company_id=$1 AND flow=$2 AND hash=$3', [p.companyId, g.flow, hash])).rows[0]!.id
  await tx.query(`UPDATE ${g.table} SET process_snapshot_id=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, snapshotId])
}

/** The snapshot a document carries (null: the default). */
export async function snapshotOf(tx: Tx, companyId: string, docType: DocType, id: string): Promise<string | null> {
  const ctx = await loadCtx(tx, companyId)
  if (ctx.plain) return null
  return (await tx.query<{ s: string | null }>(`SELECT process_snapshot_id AS s FROM ${GATES[docType].table} WHERE company_id=$1 AND id=$2`, [companyId, id])).rows[0]?.s ?? null
}

/** The setup a document in progress follows: the one it started with. */
export async function docDef(tx: Tx, companyId: string, docType: DocType, id: string): Promise<Def | null> {
  const ctx = await loadCtx(tx, companyId)
  if (ctx.plain) return null
  return snapshotDef(tx, companyId, GATES[docType].flow, await snapshotOf(tx, companyId, docType, id))
}

/* ---- conditions ------------------------------------------------------------------------------------------ */
export interface Facts { amount: number; maxDiscountPct: number; minMarginPct: number | null; overCreditLimit: boolean; categories: string[]; branchId: string; serviceOnly: boolean; cashSale: boolean; warrantyCase?: boolean }
const money = (n: number) => `AED ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (n: number) => `${Number(n.toFixed(1))}%`

/** Does the condition hold for these facts? With the reasons in words when it does. An empty condition always holds. */
export function matches(c: Cond, f: Facts, branchName?: (id: string) => string): { ok: boolean; reasons: string[] } {
  const reasons: string[] = []
  const no = { ok: false, reasons: [] as string[] }
  if (c.amountFrom !== undefined) { if (!(f.amount > c.amountFrom)) return no; reasons.push(`total ${money(f.amount)} is above ${money(c.amountFrom)}`) }
  if (c.amountTo !== undefined) { if (!(f.amount <= c.amountTo)) return no; if (c.amountFrom === undefined) reasons.push(`total ${money(f.amount)} is up to ${money(c.amountTo)}`) }
  if (c.discountPctAbove !== undefined) { if (!(f.maxDiscountPct > c.discountPctAbove + 1e-9)) return no; reasons.push(`discount ${pct(f.maxDiscountPct)} is above ${pct(c.discountPctAbove)}`) }
  if (c.marginPctBelow !== undefined) { if (f.minMarginPct === null || !(f.minMarginPct < c.marginPctBelow - 1e-9)) return no; reasons.push(`margin ${pct(f.minMarginPct)} is below ${pct(c.marginPctBelow)}`) }
  if (c.overCreditLimit) { if (!f.overCreditLimit) return no; reasons.push('the customer is over their credit limit') }
  if (c.itemCategories?.length) { const hit = c.itemCategories.filter(x => f.categories.some(y => y.toLowerCase() === x.toLowerCase())); if (!hit.length) return no; reasons.push(`includes ${hit.join(', ')} items`) }
  if (c.branchIds?.length) { if (!c.branchIds.includes(f.branchId)) return no; reasons.push(`branch ${branchName?.(f.branchId) ?? f.branchId}`) }
  if (c.serviceOnly) { if (!f.serviceOnly) return no; reasons.push('services only') }
  if (c.cashSale) { if (!f.cashSale) return no; reasons.push('cash sale') }
  if (c.warrantyCase) { if (!f.warrantyCase) return no; reasons.push('warranty case') }
  return { ok: true, reasons }
}

/* ---- steps and business rules ---------------------------------------------------------------------------- */
const stepLabel = (flow: Flow, step: string) => CATALOG[flow].steps.find(s => s.id === step)?.label ?? step
const blocked = (message: string) => new HttpError(409, message, 'process_setup')

/** Refuse a step the company has switched off. */
export async function requireStep(tx: Tx, p: Principal, flow: Flow, step: string, branchId: string | null) {
  const def = await currentDef(tx, p, flow, branchId)
  if (def && def.steps[step] === 'disabled') throw blocked(`${stepLabel(flow, step)} is switched off in Process Setup for this ${branchId ? 'branch' : 'company'}.`)
}

/**
 * Refuse a document that leaves out a mandatory earlier step (a sales order with no quotation, an invoice with no
 * sales order, a goods receipt with no purchase order), unless an allowed skip covers it.
 */
export async function requirePrior(tx: Tx, p: Principal, flow: Flow, step: string, branchId: string, doing: string, facts: () => Promise<Partial<Facts>> | Partial<Facts>) {
  const def = await currentDef(tx, p, flow, branchId)
  if (!def || def.steps[step] !== 'mandatory') return
  const skips = def.skips.filter(s => s.step === step)
  if (skips.length) {
    const f: Facts = { amount: 0, maxDiscountPct: 0, minMarginPct: null, overCreditLimit: false, categories: [], branchId, serviceOnly: false, cashSale: false, ...(await facts()) }
    if (skips.some(s => matches(s.conditions, f).ok)) return
  }
  const allowed = skips.length ? ` Allowed without one: ${skips.map(s => s.name || matches(s.conditions, { amount: 0, maxDiscountPct: 0, minMarginPct: null, overCreditLimit: true, categories: s.conditions.itemCategories ?? [], branchId: s.conditions.branchIds?.[0] ?? branchId, serviceOnly: true, cashSale: true }).reasons.join(', ')).join('; ')}.` : ''
  throw blocked(`${stepLabel(flow, step)} is mandatory in Process Setup: ${doing}.${allowed}`)
}

/** The mode of a step in the setup that applies now (optional when nothing is set up). */
export async function stepMode(tx: Tx, p: Principal, flow: Flow, step: string, branchId: string | null): Promise<StepMode> {
  const def = await currentDef(tx, p, flow, branchId)
  return def?.steps[step] ?? 'optional'
}

/** Refuse a save that leaves a field empty which the setup makes mandatory on this step. */
export async function requireFields(tx: Tx, p: Principal, flow: Flow, step: string, branchId: string, values: Record<string, unknown>, def?: Def | null) {
  const d = def === undefined ? await currentDef(tx, p, flow, branchId) : def
  const need = d?.rules.mandatoryFields[step]
  if (!need?.length) return
  const info = CATALOG[flow].steps.find(s => s.id === step)
  const missing = need.filter(f => values[f] === undefined || values[f] === null || String(values[f]).trim() === '')
  if (missing.length) throw new HttpError(400, `${missing.map(f => info?.fields?.find(x => x.id === f)?.label ?? f).join(' and ')} ${missing.length > 1 ? 'are' : 'is'} mandatory on a ${stepLabel(flow, step).toLowerCase()} (Process Setup).`, `fields_required:${missing.join(',')}`)
}

/** A business rule of the setup a document follows (its own snapshot), or of the setup in force now. */
export async function ruleOf<K extends keyof Def['rules']>(tx: Tx, p: Principal, flow: Flow, rule: K, at: { docType: DocType; id: string } | { branchId: string | null }): Promise<Def['rules'][K]> {
  const def = 'docType' in at ? await docDef(tx, p.companyId, at.docType, at.id) : await currentDef(tx, p, flow, at.branchId)
  return (def ?? defaultDef(flow)).rules[rule]
}

/** Refuse a part delivery, receipt or invoice where the setup wants the whole of what is left in one go. */
export function requireWhole(allowed: boolean, what: string, lines: { sku: string; left: string | number; qty: string | number | null }[]) {
  if (allowed) return
  const short = lines.find(l => D(l.left).gt(0) && (l.qty === null || D(l.qty).lt(l.left)))
  if (short) throw blocked(`Part ${what} is switched off in Process Setup: ${what === 'invoicing' ? 'invoice' : what === 'receipt' ? 'receive' : 'deliver'} everything that is left in one go (${short.sku} has ${D(short.left).toFixed()} left${short.qty === null ? '' : `, you entered ${D(short.qty).toFixed()}`}).`)
}

/** Document number: one series per company (as always), or one per branch where the setup asks for it. */
export async function docNo(tx: Tx, p: Pick<Principal, 'companyId' | 'userId'>, flow: Flow, type: string, date: string, branchId: string | null): Promise<string> {
  const def = branchId ? await currentDef(tx, p, flow, branchId) : null
  if (!def || def.rules.numbering !== 'branch' || !branchId) return nextDocNo(tx, p.companyId, type, date)
  const code = (await tx.query<{ code: string }>('SELECT code FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, branchId])).rows[0]?.code
  if (!code) return nextDocNo(tx, p.companyId, type, date)
  return nextDocNo(tx, p.companyId, `${type}@${code}`, date, `${type}-${code}`)
}

/* ---- documents at a gate --------------------------------------------------------------------------------- */
interface DocRow { id: string; docNo: string; status: string; version: number; branchId: string; amount: string; partyId: string | null; partyName: string; createdBy: string | null; snapshotId: string | null }
const DOC_SQL: Record<DocType, string> = {
  quotation: `SELECT q.id, q.doc_no AS "docNo", q.status, q.version, q.branch_id AS "branchId", q.total AS amount, q.customer_id AS "partyId", c.name AS "partyName", q.created_by AS "createdBy", q.process_snapshot_id AS "snapshotId"
                FROM quotation q JOIN party c ON c.company_id=q.company_id AND c.id=q.customer_id WHERE q.company_id=$1 AND q.id = ANY($2)`,
  sales_order: `SELECT o.id, o.doc_no AS "docNo", o.status, o.version, o.branch_id AS "branchId", o.total AS amount, o.customer_id AS "partyId", c.name AS "partyName", o.created_by AS "createdBy", o.process_snapshot_id AS "snapshotId"
                  FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id WHERE o.company_id=$1 AND o.id = ANY($2)`,
  purchase_order: `SELECT o.id, o.doc_no AS "docNo", o.status, o.version, o.branch_id AS "branchId", o.total AS amount, o.supplier_id AS "partyId", s.name AS "partyName", o.created_by AS "createdBy", o.process_snapshot_id AS "snapshotId"
                     FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id WHERE o.company_id=$1 AND o.id = ANY($2)`,
  sales_return: `SELECT r.id, r.doc_no AS "docNo", r.status, r.version, r.branch_id AS "branchId", r.amount, r.party_id AS "partyId", c.name AS "partyName", r.created_by AS "createdBy", r.process_snapshot_id AS "snapshotId"
                   FROM return_request r JOIN party c ON c.company_id=r.company_id AND c.id=r.party_id WHERE r.company_id=$1 AND r.kind='sales' AND r.id = ANY($2)`,
  purchase_return: `SELECT r.id, r.doc_no AS "docNo", r.status, r.version, r.branch_id AS "branchId", r.amount, r.party_id AS "partyId", c.name AS "partyName", r.created_by AS "createdBy", r.process_snapshot_id AS "snapshotId"
                      FROM return_request r JOIN party c ON c.company_id=r.company_id AND c.id=r.party_id WHERE r.company_id=$1 AND r.kind='purchase' AND r.id = ANY($2)`,
  transfer: `SELECT t.id, t.doc_no AS "docNo", t.status, t.version, f.branch_id AS "branchId",
                    COALESCE((SELECT sum(l.qty * COALESCE(NULLIF(ic.avg_cost,0), i.std_cost)) FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
                               LEFT JOIN item_cost ic ON ic.company_id=l.company_id AND ic.sku=l.sku WHERE l.company_id=t.company_id AND l.transfer_id=t.id), 0)::numeric(18,2) AS amount,
                    NULL AS "partyId", f.name || ' to ' || w.name AS "partyName", t.created_by AS "createdBy", t.process_snapshot_id AS "snapshotId"
               FROM transfer t JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.to_wh WHERE t.company_id=$1 AND t.id = ANY($2)`,
}
async function docRows(tx: Tx, companyId: string, docType: DocType, ids: string[]): Promise<Map<string, DocRow>> {
  const out = new Map<string, DocRow>()
  if (ids.length) for (const r of (await tx.query<DocRow>(DOC_SQL[docType], [companyId, ids])).rows) out.set(r.id, r)
  return out
}

/** What the rules can look at on a document: its total, discounts, margin, item categories and the customer's credit. */
async function factsOf(tx: Tx, companyId: string, docType: DocType, d: DocRow, wantCredit: boolean): Promise<Facts> {
  const f: Facts = { amount: Number(d.amount), maxDiscountPct: 0, minMarginPct: null, overCreditLimit: false, categories: [], branchId: d.branchId, serviceOnly: false, cashSale: false }
  if (docType === 'quotation' || docType === 'sales_order') {
    const lines = (await tx.query<{ qty: string; unit_price: string; discount: string; net: string; category: string; kind: string; cost: string }>(
      `SELECT l.qty, l.unit_price, l.discount, l.net, i.category, i.kind, COALESCE(NULLIF(ic.avg_cost,0), i.std_cost) AS cost
         FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN item_cost ic ON ic.company_id=l.company_id AND ic.sku=l.sku
        WHERE l.company_id=$1 AND l.doc_kind=$2 AND l.doc_id=$3`, [companyId, docType === 'quotation' ? 'q' : 'so', d.id])).rows
    for (const l of lines) {
      const gross = Number(l.qty) * Number(l.unit_price), net = Number(l.net)
      if (gross > 0) f.maxDiscountPct = Math.max(f.maxDiscountPct, Number(l.discount) / gross * 100)
      if (l.kind === 'stock' && net > 0) { const m = (net - Number(l.qty) * Number(l.cost)) / net * 100; f.minMarginPct = f.minMarginPct === null ? m : Math.min(f.minMarginPct, m) }
    }
    f.categories = [...new Set(lines.map(l => l.category).filter(Boolean))]
    f.serviceOnly = lines.length > 0 && lines.every(l => l.kind !== 'stock')
    if (wantCredit && d.partyId) {
      const c = (await tx.query<{ credit_limit: string; on_stop: boolean }>(`SELECT credit_limit, on_stop FROM party WHERE company_id=$1 AND id=$2`, [companyId, d.partyId])).rows[0]
      if (c?.on_stop) f.overCreditLimit = true
      else if (c && !D(c.credit_limit).isZero()) {
        const { exposure } = await import('../routes/sales.js')
        const owed = await exposure(tx, companyId, d.partyId, docType === 'sales_order' ? d.id : undefined)
        f.overCreditLimit = owed.plus(d.amount).gt(c.credit_limit)
      }
    }
  } else if (docType === 'purchase_order') {
    f.categories = (await tx.query<{ category: string }>(`SELECT DISTINCT i.category FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.po_id=$2 AND i.category <> ''`, [companyId, d.id])).rows.map(r => r.category)
  } else if (docType === 'sales_return' || docType === 'purchase_return') {
    const r = (await tx.query<{ categories: string[]; warranty: boolean }>('SELECT categories, warranty FROM return_request WHERE company_id=$1 AND id=$2', [companyId, d.id])).rows[0]
    f.categories = r?.categories ?? []
    f.warrantyCase = !!r?.warranty
  } else {
    f.categories = (await tx.query<{ category: string }>(`SELECT DISTINCT i.category FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.transfer_id=$2 AND i.category <> ''`, [companyId, d.id])).rows.map(r => r.category)
  }
  return f
}

/** On a level where everyone named must approve: is one of this user's places still open? (One Finance user approving fills the Finance place.) */
function stillOpen(req: Req, n: Names, slots: string[], steps: Step[]): boolean {
  const level = req.rule.levels[req.current_level - 1]
  if (!level || level.need !== 'all') return true
  const filled = new Set<string>()
  for (const s of steps) if (s.request_id === req.id && s.level_no === req.current_level && s.decision === 'approved') { const id = s.acting_for ?? s.approver_id; filled.add(`role:${n.users.get(id)?.roleId}`); filled.add(`user:${id}`) }
  return slots.some(x => x === 'escalation' || x === 'owner' || !filled.has(x))
}

interface Names { roles: Map<string, { name: string; perms: Perms }>; users: Map<string, { name: string; email: string; roleId: string; active: boolean; allBranches: boolean; branches: string[] }>; branches: Map<string, string> }
async function names(tx: Tx, companyId: string): Promise<Names> {
  const roles = new Map((await tx.query<{ id: string; name: string; perms: Perms }>('SELECT id, name, perms FROM role WHERE company_id=$1', [companyId])).rows.map(r => [r.id, { name: r.name, perms: r.perms }]))
  const users = new Map((await tx.query<{ id: string; name: string; email: string; role_id: string; active: boolean; all_branches: boolean; branches: string[] | null }>(
    `SELECT u.id, u.name, u.email, u.role_id, u.active, u.all_branches, (SELECT array_agg(b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id) AS branches
       FROM app_user u WHERE u.company_id=$1`, [companyId])).rows.map(u => [u.id, { name: u.name, email: u.email, roleId: u.role_id, active: u.active, allBranches: u.all_branches, branches: u.branches ?? [] }]))
  const branches = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [companyId])).rows.map(b => [b.id, b.name]))
  return { roles, users, branches }
}

/** Who approves when the credit limit is set to "send for approval" and no rule of the company's own covers it: roles that post in Finance. */
function creditRule(n: Names): ApprovalRule {
  const roles = [...n.roles].filter(([, r]) => r.perms.finance?.includes('post')).map(([id]) => id)
  return { id: 'credit-limit', name: 'Customer over credit limit', gate: GATES.sales_order.gate, active: true, conditions: { overCreditLimit: true }, levels: [{ name: 'Finance', need: 'any', roles: roles.length ? roles : ['owner'], users: [] }] }
}

/** The first rule of the document's setup that holds for it, with the reasons in words; null when it needs no approval. */
async function ruleFor(tx: Tx, companyId: string, docType: DocType, d: DocRow, def: Def, n: Names): Promise<{ rule: ApprovalRule; reasons: string[]; facts: Facts } | null> {
  const gate = GATES[docType].gate
  const rules = def.approvals.filter(r => r.active && r.gate === gate)
  const creditMode = docType === 'sales_order' && def.rules.creditLimit === 'approval'
  if (!rules.length && !creditMode) return null
  const wantCredit = creditMode || rules.some(r => r.conditions.overCreditLimit)
  const facts = await factsOf(tx, companyId, docType, d, wantCredit)
  const bn = (id: string) => n.branches.get(id) ?? id
  for (const rule of rules) {
    const m = matches(rule.conditions, facts, bn)
    if (m.ok) {
      const reasons = [...m.reasons]
      if (creditMode && facts.overCreditLimit && !rule.conditions.overCreditLimit) reasons.push('the customer is over their credit limit')
      return { rule, reasons: reasons.length ? reasons : ['every ' + GATES[docType].doc.toLowerCase() + ' needs approval'], facts }
    }
  }
  if (creditMode && facts.overCreditLimit) return { rule: creditRule(n), reasons: ['the customer is over their credit limit'], facts }
  return null
}

const levelName = (l: Level, n: Names) => l.name || [...l.roles.map(r => n.roles.get(r)?.name ?? r), ...l.users.map(u => n.users.get(u)?.name ?? u)].join(l.need === 'all' ? ' and ' : ' or ')

interface Req { id: string; doc_type: DocType; doc_id: string; doc_no: string; doc_version: number; gate: string; branch_id: string; party_name: string; amount: string; rule: ApprovalRule; reasons: string[]; status: string; current_level: number
  level_started_at: Date; escalated: boolean; note: string; requested_by: string; requested_at: Date; decided_at: Date | null }
interface Step { request_id: string; level_no: number; approver_id: string; acting_for: string | null; decision: string; reason: string; at: Date }

async function latestRequests(tx: Tx, companyId: string, docType: DocType, ids: string[]): Promise<Map<string, Req>> {
  const out = new Map<string, Req>()
  if (!ids.length) return out
  for (const r of (await tx.query<Req>(`SELECT DISTINCT ON (doc_id) * FROM approval_request WHERE company_id=$1 AND doc_type=$2 AND doc_id = ANY($3) ORDER BY doc_id, requested_at DESC, id`, [companyId, docType, ids])).rows) out.set(r.doc_id, r)
  return out
}
async function delegations(tx: Tx, companyId: string): Promise<{ user_id: string; delegate_id: string }[]> {
  return (await tx.query<{ user_id: string; delegate_id: string }>(`SELECT user_id, delegate_id FROM approval_delegate WHERE company_id=$1 AND active AND from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date AND to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date`, [companyId])).rows
}

/**
 * Who may decide the current level of a request: users in the level's roles or named on it, who can see the
 * document's branch, never the person who raised it (unless the Owner); the escalation role or user once the level
 * has escalated; and the delegate of any of them who is away. If nobody at all is left, the Owners decide.
 */
function approvers(req: Req, n: Names, dels: { user_id: string; delegate_id: string }[]): Map<string, { slots: string[]; actingFor: string | null }> {
  const level = req.rule.levels[req.current_level - 1]
  const out = new Map<string, { slots: string[]; actingFor: string | null }>()
  if (!level) return out
  const okUser = (id: string) => { const u = n.users.get(id); return !!u && u.active && (u.allBranches || u.branches.includes(req.branch_id)) && (id !== req.requested_by || u.roleId === 'owner') }
  const direct = new Map<string, string[]>()
  const add = (id: string, slot: string) => { if (okUser(id)) direct.set(id, [...(direct.get(id) ?? []), slot]) }
  for (const [id, u] of n.users) if (level.roles.includes(u.roleId)) add(id, `role:${u.roleId}`)
  for (const id of level.users) add(id, `user:${id}`)
  if (req.escalated) {
    for (const [id, u] of n.users) if (level.escalateToRole && u.roleId === level.escalateToRole) add(id, 'escalation')
    if (level.escalateToUser) add(level.escalateToUser, 'escalation')
  }
  if (!direct.size) for (const [id, u] of n.users) if (u.roleId === 'owner' && u.active) direct.set(id, ['owner'])
  for (const [id, slots] of direct) out.set(id, { slots, actingFor: null })
  for (const d of dels) {
    const forSlots = direct.get(d.user_id), del = n.users.get(d.delegate_id)
    if (!forSlots || !del?.active || d.delegate_id === req.requested_by) continue
    if (!out.has(d.delegate_id)) out.set(d.delegate_id, { slots: forSlots, actingFor: d.user_id })
  }
  return out
}

export interface ApprovalView {
  /** required: must be sent for approval. pending: waiting. approved / rejected / sent_back: the last decision. */
  status: 'required' | 'pending' | 'approved' | 'rejected' | 'sent_back'
  message: string; rule: string; reasons: string[]; requestId: string | null
  level?: number; levels?: number; waitingFor?: string; since?: string; escalated?: boolean; canDecide?: boolean
  decidedBy?: string; decisionReason?: string
}

function view(req: Req, n: Names, steps: Step[], canDecide: boolean): ApprovalView {
  const level = req.rule.levels[req.current_level - 1]
  const why = req.reasons.join('; ')
  const last = steps.filter(s => s.request_id === req.id).sort((a, b) => +b.at - +a.at)[0]
  const by = last ? `${n.users.get(last.approver_id)?.name ?? 'Someone'}${last.acting_for ? ` for ${n.users.get(last.acting_for)?.name ?? 'a colleague'}` : ''}` : ''
  const base = { rule: req.rule.name, reasons: req.reasons, requestId: req.id, level: req.current_level, levels: req.rule.levels.length }
  if (req.status === 'pending') {
    const who = level ? levelName(level, n) : 'the Owner'
    return { ...base, status: 'pending', waitingFor: who, since: req.level_started_at.toISOString(), escalated: req.escalated, canDecide,
      message: `Waiting for ${who} approval – ${why}${req.rule.levels.length > 1 ? ` (level ${req.current_level} of ${req.rule.levels.length})` : ''}${req.escalated ? '. Escalated: not decided in time.' : ''}` }
  }
  if (req.status === 'approved') return { ...base, status: 'approved', decidedBy: by, message: `Approved${by ? ` by ${by}` : ''} – ${why}` }
  if (req.status === 'rejected') return { ...base, status: 'rejected', decidedBy: by, decisionReason: last?.reason ?? '', message: `Rejected${by ? ` by ${by}` : ''}: ${last?.reason ?? ''}` }
  return { ...base, status: 'sent_back', decidedBy: by, decisionReason: last?.reason ?? '', message: `Sent back for revision${by ? ` by ${by}` : ''}: ${last?.reason ?? ''}` }
}

type WithActions = { id: string; actions: string[] }
// the gated step waits on a document that is still open: a draft, except a quotation, whose gate (convert) applies once
// it is submitted, Ready to send or Sent (BRD 20 Dec, BR-104/BR-107); a quotation still in draft cannot be converted at all
const isDraft = (status: string, docType?: DocType) => docType === 'quotation' ? status === 'ready' || status === 'sent' : status === 'draft'

/**
 * The single place that turns "what the document could do next" into "what this company's setup allows now":
 * given documents with the actions the flow offers, it holds the gated action behind approval where a rule applies,
 * offers Approve / Reject / Send back to those who may decide, and adds the approval state for the screens' banner.
 * A company with no setup of its own gets its documents back untouched.
 */
export async function decorate<T extends WithActions>(tx: Tx, p: Principal, docType: DocType, docs: T[]): Promise<(T & { approval?: ApprovalView })[]> {
  if (!docs.length) return docs
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return docs
  const g = GATES[docType]
  const rows = await docRows(tx, p.companyId, docType, docs.map(d => d.id))
  const open = [...rows.values()].filter(d => isDraft(d.status, docType))
  if (!open.length) return docs
  const reqs = await latestRequests(tx, p.companyId, docType, open.map(d => d.id))
  let n: Names | null = null, dels: { user_id: string; delegate_id: string }[] | null = null, steps: Step[] | null = null
  const out: (T & { approval?: ApprovalView })[] = []
  for (const doc of docs) {
    const d = rows.get(doc.id)
    if (!d || !isDraft(d.status, docType)) { out.push(doc); continue }
    const def = await snapshotDef(tx, p.companyId, g.flow, d.snapshotId)
    const has = def.approvals.some(r => r.active && r.gate === g.gate) || (docType === 'sales_order' && def.rules.creditLimit === 'approval')
    const req = reqs.get(d.id)
    const live = req && req.doc_version === d.version ? req : null
    if (!has && !live) { out.push(doc); continue }
    n ??= await names(tx, p.companyId)
    if (live && live.status !== 'cancelled') {
      dels ??= await delegations(tx, p.companyId)
      steps ??= (await tx.query<Step>(`SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2)`, [p.companyId, [...reqs.values()].map(r => r.id)])).rows
      const mine = live.status === 'pending' ? approvers(live, n, dels).get(p.userId) : undefined
      const decided = mine && steps.some(s => s.request_id === live.id && s.level_no === live.current_level && s.approver_id === p.userId)
      const canDecide = !!mine && !decided && stillOpen(live, n, mine.slots, steps)
      const v = view(live, n, steps, canDecide)
      if (live.status === 'approved') { out.push({ ...doc, approval: v }); continue }
      if (live.status === 'pending') {
        out.push({ ...doc, actions: [...doc.actions.filter(a => a !== g.action), ...(canDecide ? ['approve', 'reject', 'send_back'] : [])], approval: v })
        continue
      }
      // rejected or sent back: it can be changed and sent again
      const again = await ruleFor(tx, p.companyId, docType, d, def, n)
      if (again) { out.push({ ...doc, actions: doc.actions.map(a => a === g.action ? 'submit_approval' : a), approval: v }); continue }
      out.push({ ...doc, approval: v }); continue
    }
    const hit = await ruleFor(tx, p.companyId, docType, d, def, n)
    if (!hit) { out.push(doc); continue }
    const who = levelName(hit.rule.levels[0]!, n)
    out.push({ ...doc, actions: doc.actions.map(a => a === g.action ? 'submit_approval' : a),
      approval: { status: 'required', rule: hit.rule.name, reasons: hit.reasons, requestId: null, levels: hit.rule.levels.length, waitingFor: who, message: `Needs ${who} approval – ${hit.reasons.join('; ')}` } })
  }
  return out
}
export async function decorateOne<T extends WithActions>(tx: Tx, p: Principal, docType: DocType, doc: T): Promise<T & { approval?: ApprovalView }> {
  return (await decorate(tx, p, docType, [doc]))[0]!
}

/**
 * Server-side enforcement of the gate: called by the endpoint of the gated action (confirm, accept, dispatch) in its
 * own transaction. Passes when no rule applies or the document, unchanged since, was approved; otherwise refuses
 * with the message the screen shows. Returns whether an approval covered a customer over their credit limit.
 */
export async function assertGate(tx: Tx, p: Principal, docType: DocType, id: string): Promise<{ approved: boolean; creditApproved: boolean; needs?: ApprovalView }> {
  const need = await gateState(tx, p, docType, id)
  if (need.needs) throw new HttpError(409, need.needs.status === 'pending' ? need.needs.message : `${need.needs.message}. Send it for approval first.`, 'approval_required')
  return need
}
/** As assertGate, without refusing: what the gate needs for this document right now. */
export async function gateState(tx: Tx, p: Principal, docType: DocType, id: string): Promise<{ approved: boolean; creditApproved: boolean; needs?: ApprovalView }> {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return { approved: false, creditApproved: false }
  const d = (await docRows(tx, p.companyId, docType, [id])).get(id)
  if (!d) return { approved: false, creditApproved: false }
  const def = await snapshotDef(tx, p.companyId, GATES[docType].flow, d.snapshotId)
  const req = (await latestRequests(tx, p.companyId, docType, [id])).get(id)
  const live = req && req.doc_version === d.version ? req : null
  const has = def.approvals.some(r => r.active && r.gate === GATES[docType].gate) || (docType === 'sales_order' && def.rules.creditLimit === 'approval')
  if (!has && !live) return { approved: false, creditApproved: false }
  const n = await names(tx, p.companyId)
  if (live?.status === 'approved') return { approved: true, creditApproved: live.reasons.some(r => r.includes('credit limit')) }
  if (live?.status === 'pending') return { approved: false, creditApproved: false, needs: view(live, n, [], false) }
  const hit = await ruleFor(tx, p.companyId, docType, d, def, n)
  if (!hit) return { approved: false, creditApproved: false }
  const who = levelName(hit.rule.levels[0]!, n)
  return { approved: false, creditApproved: false, needs: { status: 'required', rule: hit.rule.name, reasons: hit.reasons, requestId: null, waitingFor: who, message: `Needs ${who} approval – ${hit.reasons.join('; ')}` } }
}

/* ---- notifications --------------------------------------------------------------------------------------- */
interface Msg { docType?: DocType | string; docId?: string; docNo?: string; title: string; body?: string; makerId?: string | null; approverIds?: string[]; branchId?: string | null; skip?: string }
async function send(tx: Tx, companyId: string, def: Def, event: EventId, m: Msg, n?: Names) {
  const rules = def.notifications.filter(x => x.event === event)
  if (!rules.length) return
  const nn = n ?? await names(tx, companyId)
  const to = new Map<string, Set<string>>()
  const add = (id: string | null | undefined, ch: string[]) => { if (!id || id === m.skip || !nn.users.get(id)?.active) return; const s = to.get(id) ?? new Set<string>(); ch.forEach(c => s.add(c)); to.set(id, s) }
  for (const r of rules) {
    if (r.maker) add(m.makerId, r.channels)
    if (r.approvers) for (const id of m.approverIds ?? []) add(id, r.channels)
    for (const [id, u] of nn.users) if (r.roles.includes(u.roleId) && (!m.branchId || u.allBranches || u.branches.includes(m.branchId))) add(id, r.channels)
    for (const id of r.users) add(id, r.channels)
  }
  for (const [userId, channels] of to) {
    const row = (await tx.query<{ id: string }>(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [companyId, userId, event, m.docType ?? null, m.docId ?? null, m.docNo ?? null, m.title, m.body ?? ''])).rows[0]!
    // e-mail waits in the queue until a mail service is connected
    if (channels.has('email')) await tx.query(`INSERT INTO notification_outbox (company_id, notification_id, channel, to_address, subject, body) VALUES ($1,$2,'email',$3,$4,$5)`,
      [companyId, row.id, nn.users.get(userId)!.email, m.title, m.body ?? ''])
  }
}

/** Tell the people the setup names for a step event (order confirmed, goods delivered…). Nothing happens under the default. */
export async function event(tx: Tx, p: Principal, flow: Flow, ev: EventId, m: { docType?: DocType; docId: string; docNo: string; branchId: string; title: string; body?: string; makerId?: string | null }) {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return
  const def = m.docType ? await snapshotDef(tx, p.companyId, flow, await snapshotOf(tx, p.companyId, m.docType, m.docId)) : effective(ctx, flow, m.branchId, null).def
  if (!def.notifications.some(x => x.event === ev)) return
  await send(tx, p.companyId, def, ev, { ...m, skip: p.userId })
}

/* ---- approval requests ----------------------------------------------------------------------------------- */
const docLabel = (docType: DocType) => GATES[docType].doc

/** Send a document for approval. Only someone who could take the gated step themselves may ask. */
export async function submit(tx: Tx, p: Principal, docType: DocType, id: string, mayAct: boolean, note: string, ip?: string) {
  const d = (await docRows(tx, p.companyId, docType, [id])).get(id)
  if (!d || !canBranch(p, d.branchId)) throw notFound(docLabel(docType))
  if (!mayAct) throw forbidden(`Your role cannot send this ${docLabel(docType).toLowerCase()} for approval.`)
  if (!isDraft(d.status, docType)) throw conflict(`${d.docNo} is already ${d.status.replace('_', ' ')}.`)
  await tx.query(`SELECT 1 FROM ${GATES[docType].table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])
  const ctx = await loadCtx(tx, p.companyId)
  const def = await snapshotDef(tx, p.companyId, GATES[docType].flow, ctx.plain ? null : d.snapshotId)
  const n = await names(tx, p.companyId)
  const prior = (await latestRequests(tx, p.companyId, docType, [id])).get(id)
  if (prior?.status === 'pending' && prior.doc_version === d.version) throw conflict(view(prior, n, [], false).message)
  if (prior?.status === 'approved' && prior.doc_version === d.version) throw conflict(`${d.docNo} is already approved.`)
  if (prior?.status === 'pending') await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, prior.id])
  const hit = await ruleFor(tx, p.companyId, docType, d, def, n)
  if (!hit) throw conflict(`${d.docNo} does not need approval.`)
  const rid = randomUUID()
  await tx.query(`INSERT INTO approval_request (company_id, id, doc_type, doc_id, doc_no, doc_version, gate, branch_id, party_name, amount, rule, reasons, status, requested_by, note)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending',$13,$14)`,
    [p.companyId, rid, docType, id, d.docNo, d.version, GATES[docType].gate, d.branchId, d.partyName, d.amount, JSON.stringify(hit.rule), hit.reasons, p.userId, note])
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2', [p.companyId, rid])).rows[0]!
  await audit(tx, p, 'approval_request', docType, id, { approval: prior?.status ?? 'none' }, { approval: 'pending', rule: hit.rule.name, reasons: hit.reasons, waitingFor: levelName(hit.rule.levels[0]!, n) }, ip)
  const who = [...approvers(req, n, await delegations(tx, p.companyId)).keys()]
  await send(tx, p.companyId, def, 'approval.requested', { docType, docId: id, docNo: d.docNo, makerId: p.userId, approverIds: who, branchId: d.branchId, skip: p.userId,
    title: `${docLabel(docType)} ${d.docNo} needs your approval`, body: `${p.name} sent ${d.docNo} (${d.partyName}, ${money(Number(d.amount))}) for approval: ${hit.reasons.join('; ')}.${note ? ` Note: ${note}` : ''}` }, n)
  return { requestId: rid }
}

/** Approve, reject (with a reason) or send back for revision (with a reason). */
export async function decide(tx: Tx, p: Principal, requestId: string, decision: 'approved' | 'rejected' | 'sent_back', reason: string, ip?: string) {
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, requestId])).rows[0]
  if (!req || !canBranch(p, req.branch_id)) throw notFound('Approval request')
  const n = await names(tx, p.companyId)
  await escalateDue(tx, p.companyId, [req], n)
  const d = (await docRows(tx, p.companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
  if (req.status !== 'pending') throw conflict(`${req.doc_no} is already ${req.status.replace('_', ' ')}.`)
  if (!d || !isDraft(d.status, req.doc_type) || d.version !== req.doc_version) {
    await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, req.id])
    throw conflict(`${req.doc_no} was changed after it was sent for approval. It must be sent again.`)
  }
  const mine = approvers(req, n, await delegations(tx, p.companyId)).get(p.userId)
  if (!mine) throw forbidden(req.requested_by === p.userId ? 'You cannot approve a document you raised yourself.' : 'This approval is not waiting for you.')
  const prior = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2 AND level_no=$3', [p.companyId, req.id, req.current_level])).rows
  if (prior.some(s => s.approver_id === p.userId)) throw conflict('You have already decided this approval.')
  if (!stillOpen(req, n, mine.slots, prior)) throw conflict('A colleague in your role has already approved this level.')
  if (decision !== 'approved' && reason.trim().length < 3) throw badRequest(decision === 'rejected' ? 'Say why it is rejected.' : 'Say what should be revised.')
  await tx.query(`INSERT INTO approval_step (company_id, request_id, level_no, approver_id, acting_for, decision, reason, escalated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [p.companyId, req.id, req.current_level, p.userId, mine.actingFor, decision, reason.trim(), mine.slots.includes('escalation')])
  const level = req.rule.levels[req.current_level - 1]!
  const def = await snapshotDef(tx, p.companyId, GATES[req.doc_type].flow, d.snapshotId)
  const forWhom = mine.actingFor ? ` for ${n.users.get(mine.actingFor)?.name ?? 'a colleague'}` : ''
  const base = { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: req.requested_by, branchId: req.branch_id, skip: p.userId }
  let status = 'pending', nextLevel = req.current_level
  if (decision === 'approved') {
    // "all": every role and user named on the level has approved (an escalation or Owner fallback decision stands for the level)
    const slots = [...level.roles.map(r => `role:${r}`), ...level.users.map(u => `user:${u}`)]
    const filled = new Set<string>()
    const slotsOf = (userId: string, actingFor: string | null) => { const id = actingFor ?? userId, u = n.users.get(id); return [`role:${u?.roleId}`, `user:${id}`] }
    for (const s of prior.filter(x => x.decision === 'approved')) slotsOf(s.approver_id, s.acting_for).forEach(x => filled.add(x))
    mine.slots.forEach(x => filled.add(x))
    const whole = mine.slots.includes('escalation') || mine.slots.includes('owner')
    const levelDone = level.need === 'any' || whole || slots.every(s => filled.has(s))
    if (levelDone && req.current_level >= req.rule.levels.length) status = 'approved'
    else if (levelDone) nextLevel = req.current_level + 1
  } else status = decision
  if (status !== 'pending') await tx.query(`UPDATE approval_request SET status=$3, decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, req.id, status])
  else if (nextLevel !== req.current_level) await tx.query(`UPDATE approval_request SET current_level=$3, level_started_at=now(), escalated=false WHERE company_id=$1 AND id=$2`, [p.companyId, req.id, nextLevel])
  await audit(tx, p, decision === 'approved' ? 'approve' : decision === 'rejected' ? 'reject' : 'send_back', req.doc_type, req.doc_id,
    { approval: 'pending', level: req.current_level }, { approval: status, level: nextLevel, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(mine.actingFor ? { actingFor: n.users.get(mine.actingFor)?.name } : {}), rule: req.rule.name }, ip)
  if (status === 'approved') await send(tx, p.companyId, def, 'approval.approved', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} is approved`, body: `${p.name}${forWhom} approved ${req.doc_no}. You can now ${GATES[req.doc_type].label.toLowerCase()}.` }, n)
  else if (status === 'rejected') await send(tx, p.companyId, def, 'approval.rejected', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} was rejected`, body: `${p.name}${forWhom} rejected ${req.doc_no}: ${reason.trim()}` }, n)
  else if (status === 'sent_back') await send(tx, p.companyId, def, 'approval.sent_back', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} was sent back`, body: `${p.name}${forWhom} sent ${req.doc_no} back for revision: ${reason.trim()}` }, n)
  else if (nextLevel !== req.current_level) {
    const nreq = { ...req, current_level: nextLevel, escalated: false }
    await send(tx, p.companyId, def, 'approval.requested', { ...base, approverIds: [...approvers(nreq, n, await delegations(tx, p.companyId)).keys()],
      title: `${docLabel(req.doc_type)} ${req.doc_no} needs your approval`, body: `${req.doc_no} (${req.party_name}, ${money(Number(req.amount))}) passed level ${req.current_level} and now waits for you: ${req.reasons.join('; ')}.` }, n)
  }
  return { status, level: nextLevel }
}

/** Escalate requests not decided within the hours their level allows: the escalation role or user may now decide too. */
async function escalateDue(tx: Tx, companyId: string, reqs: Req[], n: Names) {
  for (const req of reqs) {
    if (req.status !== 'pending' || req.escalated) continue
    const level = req.rule.levels[req.current_level - 1]
    if (!level?.escalateAfterHours || Date.now() - +req.level_started_at < level.escalateAfterHours * 3600_000) continue
    const r = await tx.query(`UPDATE approval_request SET escalated=true WHERE company_id=$1 AND id=$2 AND status='pending' AND NOT escalated`, [companyId, req.id])
    if (!r.rowCount) continue
    req.escalated = true
    await audit(tx, { companyId, userId: null }, 'escalate', req.doc_type, req.doc_id, { approval: 'pending', level: req.current_level }, { approval: 'pending', escalated: true, afterHours: level.escalateAfterHours, to: level.escalateToRole ? n.roles.get(level.escalateToRole)?.name : n.users.get(level.escalateToUser ?? '')?.name })
    const d = (await docRows(tx, companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
    const def = await snapshotDef(tx, companyId, GATES[req.doc_type].flow, d?.snapshotId ?? null)
    const all = approvers(req, n, await delegations(tx, companyId))
    await send(tx, companyId, def, 'approval.escalated', { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: req.requested_by, branchId: req.branch_id,
      approverIds: [...all].filter(([, v]) => v.slots.includes('escalation')).map(([id]) => id),
      title: `${docLabel(req.doc_type)} ${req.doc_no} has waited ${level.escalateAfterHours} hours for approval`, body: `${req.doc_no} (${req.party_name}, ${money(Number(req.amount))}) was not decided in time and is escalated to you: ${req.reasons.join('; ')}.` }, n)
  }
}
/** Run the escalation check for a company (the server's timer, and whenever approvals are listed). */
export async function sweep(tx: Tx, companyId: string) {
  const reqs = (await tx.query<Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND status='pending' AND NOT escalated FOR UPDATE SKIP LOCKED`, [companyId])).rows
  if (reqs.some(r => r.rule.levels[r.current_level - 1]?.escalateAfterHours)) await escalateDue(tx, companyId, reqs, await names(tx, companyId))
}

/** A pending request stops counting the moment its document is changed, cancelled or moved on some other way. */
export async function cancelPending(tx: Tx, p: Principal, docType: DocType, id: string, why: string, ip?: string) {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return
  const r = await tx.query<{ id: string }>(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3 AND status='pending' RETURNING id`, [p.companyId, docType, id])
  if (r.rowCount) await audit(tx, p, 'approval_cancel', docType, id, { approval: 'pending' }, { approval: 'cancelled', why }, ip)
}

/** The approvals list: waiting for me, sent by me, and (for those who see the setup) everything, newest first. */
export async function inbox(tx: Tx, p: Principal, scope: 'mine' | 'sent' | 'all') {
  await sweep(tx, p.companyId)
  const reqs = (await tx.query<Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND status <> 'cancelled' AND ($2 <> 'mine' OR status='pending') AND ($2 <> 'sent' OR requested_by=$3) ORDER BY (status='pending') DESC, requested_at DESC LIMIT 300`, [p.companyId, scope, p.userId])).rows
  if (!reqs.length) return []
  const n = await names(tx, p.companyId), dels = await delegations(tx, p.companyId)
  const steps = (await tx.query<Step>(`SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2) ORDER BY at`, [p.companyId, reqs.map(r => r.id)])).rows
  const out = []
  for (const r of reqs) {
    const mine = r.status === 'pending' ? approvers(r, n, dels).get(p.userId) : undefined
    const decided = steps.some(s => s.request_id === r.id && s.level_no === r.current_level && s.approver_id === p.userId)
    const canDecide = !!mine && !decided && stillOpen(r, n, mine.slots, steps)
    if (scope === 'mine' && !canDecide) continue
    if (scope === 'all' && !canBranch(p, r.branch_id)) continue
    if (scope !== 'mine' && r.requested_by !== p.userId && !canDecide && !can(p, 'settings', 'view') && !can(p, 'finance', 'view')) continue
    out.push({
      id: r.id, docType: r.doc_type, docId: r.doc_id, docNo: r.doc_no, doc: docLabel(r.doc_type), party: r.party_name, amount: r.amount, branchId: r.branch_id, branchName: n.branches.get(r.branch_id) ?? '',
      rule: r.rule.name, reasons: r.reasons, status: r.status, level: r.current_level, levels: r.rule.levels.length, note: r.note, escalated: r.escalated,
      requestedBy: n.users.get(r.requested_by)?.name ?? '', requestedAt: r.requested_at.toISOString(), decidedAt: r.decided_at?.toISOString() ?? null,
      waitingFor: r.status === 'pending' ? levelName(r.rule.levels[r.current_level - 1]!, n) : null, actingFor: mine?.actingFor ? n.users.get(mine.actingFor)?.name ?? null : null,
      message: view(r, n, steps, canDecide).message,
      steps: steps.filter(s => s.request_id === r.id).map(s => ({ level: s.level_no, by: n.users.get(s.approver_id)?.name ?? '', actingFor: s.acting_for ? n.users.get(s.acting_for)?.name ?? null : null, decision: s.decision, reason: s.reason, at: s.at.toISOString() })),
      actions: canDecide ? ['approve', 'reject', 'send_back'] : [],
    })
  }
  return out
}

export { DOC_TYPES }
