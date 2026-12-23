import { createHash, randomUUID } from 'node:crypto'
import type { Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, seesStockCost, HttpError, badRequest, conflict, forbidden, notFound, type Principal, type Perms } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D } from '../money.js'
import { today } from '../stock.js'
import { isMaster, SALE_DEFAULT, BUY_DEFAULT, type SaleOrder, type BuyOrder, CATALOG, GATES, BULK_DOCS, DOC_TYPES, defaultDef, applyOverride, canonical, stagesOf, type Def, type Override, type Flow, type DocType, type Cond, type ApprovalRule, type Level, type EventId, type StepMode, FIELDS, POSITIONS, isGroup, testsOf, type When, type Test, type FieldId, type Position, isPostingDoc, type PostingDoc, STAFF_DOCS, NO_AMOUNT, WHOLE_COMPANY } from './model.js'
import { masterFacts, WHAT_WORDS, type MasterDiff } from './masterFacts.js'
import { heldBy, requireApproved } from './hold.js'
import { calendars, workedMs, workedUntil, calendarFor, dubai, type Calendars } from './calendar.js'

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
export interface Facts { amount: number; maxDiscountPct: number; minMarginPct: number | null; overCreditLimit: boolean; categories: string[]; branchId: string; serviceOnly: boolean; cashSale: boolean; warrantyCase?: boolean
  /** the total of this document and those of the same kind for the same party that went ahead in so many days; null: no party */
  recent?: (days: number) => { total: number; count?: number } | null
  /** the facts only grouped conditions look at; read when a rule asks for them */
  more?: Partial<Record<FieldId, number | boolean | string[] | null>>; labels?: Record<string, string> }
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

/** What a document's value is for a test: a number, yes/no, a list of ids, or null when it is not known. */
function factValue({ field: id, days }: Test, f: Facts): number | boolean | string[] | null {
  switch (id) {
    case 'recentTotal': return f.recent?.(days ?? 1)?.total ?? null
    case 'amount': return f.amount
    case 'discountPct': return f.maxDiscountPct
    case 'marginPct': return f.minMarginPct
    case 'overCreditLimit': return f.overCreditLimit
    case 'serviceOnly': return f.serviceOnly
    case 'warrantyCase': return !!f.warrantyCase
    case 'category': return f.categories
    case 'branch': return [f.branchId]
    default: return f.more?.[id] ?? null
  }
}
const YES: Partial<Record<FieldId, [string, string]>> = {
  overCreditLimit: ['the customer is over their credit limit', 'the customer is within their credit'], newParty: ['new customer or supplier', 'nothing new about the customer or supplier'],
  billAhead: ['billed before the goods are received', 'everything billed was received'], billOffOrder: ['has a line that is not on a purchase order', 'every line is on a purchase order'],
  serviceOnly: ['services only', 'includes stock items'], warrantyCase: ['warranty case', 'not a warranty case'], noCreditLimit: ['no credit limit is set', 'a credit limit is set'],
}
const overDays = (days: number, f: Facts) => { const n = f.recent?.(days)?.count ?? 0; return `the total ${days === 1 ? 'of today' : `over ${days} days`}${n > 1 ? ` (${n} documents, this one included)` : ''}` }
function testHolds(t: Test, f: Facts, name: (id: string) => string): string | null {
  const field = FIELDS.find(x => x.id === t.field)!
  const v = factValue(t, f)
  const lab = t.field === 'recentTotal' ? overDays(t.days ?? 1, f) : t.field === 'amount' ? 'total' : t.field === 'discountPct' ? 'discount' : t.field === 'marginPct' ? 'margin' : t.field === 'creditDays' ? 'payment terms' : t.field === 'billPriceOver' ? 'price over the purchase order by' : t.field === 'budgetUsed' ? 'budget used' : t.field === 'priceChange' ? 'the selling price moves by' : field.label.toLowerCase()
  if (t.op === 'empty') return v === null || (Array.isArray(v) && !v.length) ? `${lab} is not known` : null
  if (v === null) return null
  if (typeof v === 'boolean') return t.op === 'yes' ? (v ? YES[t.field]?.[0] ?? lab : null) : t.op === 'no' ? (v ? null : YES[t.field]?.[1] ?? `not ${lab}`) : null
  if (Array.isArray(v)) {
    if (!v.length) return null
    const has = new Set((t.values ?? []).map(x => x.toLowerCase())), hit = v.filter(x => has.has(x.toLowerCase()))
    if (t.field === 'masterWhat') return t.op === 'in' ? hit.map(x => WHAT_WORDS[x] ?? x).join(' and ') || null : hit.length ? null : v.map(x => WHAT_WORDS[x] ?? x).join(' and ')
    if (t.op === 'in') return hit.length ? `${lab} ${hit.map(name).join(', ')}` : null
    return t.op === 'notIn' && !hit.length ? `${lab} is not ${(t.values ?? []).map(name).join(' or ')}` : null
  }
  // money is compared exactly; percentages allow for the last digit of a division
  const d = D(t.field === 'amount' || t.field === 'recentTotal' || t.field === 'creditDays' ? v : v.toFixed(6)), a = t.value ?? 0
  const show = (n: number) => 'unit' in field && field.unit === 'AED' ? money(n) : 'unit' in field && field.unit === '%' ? pct(n) : `${n} days`
  switch (t.op) {
    case 'gt': return d.gt(a) ? `${lab} ${show(v)} is above ${show(a)}` : null
    case 'gte': return d.gte(a) ? `${lab} ${show(v)} is at least ${show(a)}` : null
    case 'lt': return d.lt(a) ? `${lab} ${show(v)} is below ${show(a)}` : null
    case 'lte': return d.lte(a) ? `${lab} ${show(v)} is up to ${show(a)}` : null
    case 'between': return d.gte(a) && d.lte(t.to ?? a) ? `${lab} ${show(v)} is from ${show(a)} to ${show(t.to ?? a)}` : null
    default: return null
  }
}
/** Do the grouped conditions hold? With the tests that held, in words. Every test is looked at, so the reasons are complete. */
export function whenHolds(g: When | undefined, f: Facts, name: (id: string) => string = x => x): { ok: boolean; reasons: string[] } {
  if (!g) return { ok: true, reasons: [] }
  const got = g.items.map(x => { if (isGroup(x)) return whenHolds(x, f, name); const w = testHolds(x, f, name); return { ok: w !== null, reasons: w ? [w] : [] } })
  const ok = g.join === 'all' ? got.every(x => x.ok) : got.some(x => x.ok)
  return { ok, reasons: ok ? [...new Set(got.filter(x => x.ok).flatMap(x => x.reasons))] : [] }
}
/** Does a rule hold: its simple conditions and its grouped ones. */
export function ruleHolds(r: ApprovalRule, f: Facts, branchName?: (id: string) => string): { ok: boolean; reasons: string[] } {
  const a = matches(r.conditions, f, branchName)
  if (!a.ok) return a
  const b = whenHolds(r.when, f, id => f.labels?.[id] ?? branchName?.(id) ?? id)
  return b.ok ? { ok: true, reasons: [...new Set([...a.reasons, ...b.reasons])] } : { ok: false, reasons: [] }
}

/* ---- steps and business rules ---------------------------------------------------------------------------- */
const stepLabel = (flow: Flow, step: string) => CATALOG[flow].steps.find(s => s.id === step)?.label ?? step
const blocked = (message: string) => new HttpError(409, message, 'process_setup')

/** Refuse a step the company has switched off. */
export async function requireStep(tx: Tx, p: Principal, flow: Flow, step: string, branchId: string | null) {
  const def = await currentDef(tx, p, flow, branchId)
  if (def && def.steps[step] === 'disabled') throw blocked(`${stepLabel(flow, step)} is switched off in Workflow Studio for this ${branchId ? 'branch' : 'company'}.`)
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
  throw blocked(`${stepLabel(flow, step)} is mandatory in Workflow Studio: ${doing}.${allowed}`)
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
  if (missing.length) throw new HttpError(400, `${missing.map(f => info?.fields?.find(x => x.id === f)?.label ?? f).join(' and ')} ${missing.length > 1 ? 'are' : 'is'} mandatory on a ${stepLabel(flow, step).toLowerCase()} (Workflow Studio).`, `fields_required:${missing.join(',')}`)
}

/** A business rule of the setup a document follows (its own snapshot), or of the setup in force now. */
export async function ruleOf<K extends keyof Def['rules']>(tx: Tx, p: Principal, flow: Flow, rule: K, at: { docType: DocType; id: string } | { branchId: string | null }): Promise<Def['rules'][K]> {
  const def = 'docType' in at ? await docDef(tx, p.companyId, at.docType, at.id) : await currentDef(tx, p, flow, at.branchId)
  return (def ?? defaultDef(flow)).rules[rule]
}

/** Client list 23 Dec (DN-04): may this user send a delivery out without stock at a branch? The setup in force there allows it
 *  and so does their role (the Owner always has the right). Off everywhere until a company switches it on. */
export async function deliversNoStock(tx: Tx, p: Principal, branchId: string | null): Promise<boolean> {
  if (!(await currentDef(tx, p, 'sales', branchId))?.rules.deliverNoStock) return false
  return p.roleId === 'owner' || !!(await tx.query<{ ok: boolean }>('SELECT deliver_no_stock AS ok FROM role WHERE company_id=$1 AND id=$2', [p.companyId, p.roleId])).rows[0]?.ok
}
/** The branches where they may, for the screens (null: nowhere). */
export async function noStockBranches(tx: Tx, p: Principal): Promise<string[] | null> {
  if ((await loadCtx(tx, p.companyId)).plain) return null
  const out: string[] = []
  for (const { id } of (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [p.companyId])).rows) if (await deliversNoStock(tx, p, id)) out.push(id)
  return out.length ? out : null
}

/** The orders of documents a sales order follows: those of the setup it started with (`so`), or in force now at a branch. */
export async function saleOrder(tx: Tx, p: Pick<Principal, 'companyId' | 'userId'>, at: { so: string } | { branchId: string | null }): Promise<SaleOrder[]> {
  const def = 'so' in at ? await docDef(tx, p.companyId, 'sales_order', at.so) : await currentDef(tx, p, 'sales', at.branchId)
  return def?.rules.saleOrder ?? SALE_DEFAULT // a setup kept before the choice existed has none
}
/** The same for a purchase order. */
export async function buyOrder(tx: Tx, p: Pick<Principal, 'companyId' | 'userId'>, at: { po: string } | { branchId: string | null }): Promise<BuyOrder[]> {
  const def = 'po' in at ? await docDef(tx, p.companyId, 'purchase_order', at.po) : await currentDef(tx, p, 'purchase', at.branchId)
  return def?.rules.buyOrder ?? BUY_DEFAULT
}
/** The orders of documents of many sales or purchase orders at once, by id; those on the default are left out. */
export async function chosenOrders(tx: Tx, companyId: string, docType: 'sales_order' | 'purchase_order', ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!ids.length || (await loadCtx(tx, companyId)).plain) return out
  const { table, flow } = GATES[docType]
  for (const r of (await tx.query<{ id: string; s: string }>(`SELECT id, process_snapshot_id AS s FROM ${table} WHERE company_id=$1 AND id = ANY($2) AND process_snapshot_id IS NOT NULL`, [companyId, ids])).rows) {
    const { rules } = await snapshotDef(tx, companyId, flow, r.s)
    const v: string[] | undefined = docType === 'sales_order' ? rules.saleOrder : rules.buyOrder
    if (v && v.join() !== (docType === 'sales_order' ? SALE_DEFAULT : BUY_DEFAULT).join()) out.set(r.id, v)
  }
  return out
}
/** The orders of documents in force now at each branch, for the screens' buttons; null while every branch follows the default. */
export async function branchOrders(tx: Tx, companyId: string): Promise<{ sale: Record<string, SaleOrder[]>; buy: Record<string, BuyOrder[]> } | null> {
  const ctx = await loadCtx(tx, companyId)
  if (ctx.plain) return null
  const sale: Record<string, SaleOrder[]> = {}, buy: Record<string, BuyOrder[]> = {}
  for (const { id } of (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [companyId])).rows) {
    const s = effective(ctx, 'sales', id, null).def.rules.saleOrder ?? SALE_DEFAULT, b = effective(ctx, 'purchase', id, null).def.rules.buyOrder ?? BUY_DEFAULT
    if (s.join() !== SALE_DEFAULT.join()) sale[id] = s
    if (b.join() !== BUY_DEFAULT.join()) buy[id] = b
  }
  return Object.keys(sale).length || Object.keys(buy).length ? { sale, buy } : null
}
/** Refuse a document out of turn, naming the one to do first. */
export const outOfTurn = (message: string) => new HttpError(409, `${message} (order of documents, Workflow Studio)`, 'document_order')

/** Refuse a part delivery, receipt or invoice where the setup wants the whole of what is left in one go. */
export function requireWhole(allowed: boolean, what: string, lines: { sku: string; left: string | number; qty: string | number | null }[]) {
  if (allowed) return
  const short = lines.find(l => D(l.left).gt(0) && (l.qty === null || D(l.qty).lt(l.left)))
  if (short) throw blocked(`Part ${what} is switched off in Workflow Studio: ${what === 'invoicing' ? 'invoice' : what === 'receipt' ? 'receive' : 'deliver'} everything that is left in one go (${short.sku} has ${D(short.left).toFixed()} left${short.qty === null ? '' : `, you entered ${D(short.qty).toFixed()}`}).`)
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
export interface DocRow { id: string; docNo: string; status: string; version: number; branchId: string; amount: string; partyId: string | null; partyName: string; createdBy: string | null; snapshotId: string | null
  /** a document just posted, read back in the posting's own transaction (process/posting.ts): what the rules look at on it */
  /** a new or changed customer, supplier or item */ master?: MasterDiff
  posted?: { wh: string | null; currency: string | null; supplier: boolean; lines: { sku: string; qty: string; unitPrice: string; discount: string; net: string }[]
    /** the employee a claim or a leave request is about, and the leave asked for */ staff?: { userId: string | null; department: string; leaveDays: number | null; leaveType: string | null } } }
/** A posting document waits as its draft. Its amount here is only the screen's label: the rules read the posting itself. */
const DRAFT_SQL = `SELECT d.id, d.draft_no AS "docNo", d.status, d.version, COALESCE(d.branch_id,'') AS "branchId", COALESCE(d.amount,0)::text AS amount, NULL AS "partyId", d.party_name AS "partyName", d.created_by AS "createdBy", d.process_snapshot_id AS "snapshotId"
                     FROM posting_draft d WHERE d.company_id=$1 AND d.id = ANY($2)`
const DOC_SQL: Record<Exclude<DocType, PostingDoc>, string> = {
  // a customer, supplier or item is looked at as it was and as it is to be (process/masterFacts.ts)
  customer: `SELECT m.id, m.doc_no AS "docNo", m.status, m.version, '' AS "branchId", '0' AS amount, NULL AS "partyId", m.name AS "partyName", m.created_by AS "createdBy", m.process_snapshot_id AS "snapshotId",
                    json_build_object('action', m.action, 'before', m.before, 'after', m.after, 'fields', m.fields, 'what', m.what) AS master FROM master_change m WHERE m.company_id=$1 AND m.kind='customer' AND m.id = ANY($2)`,
  supplier: `SELECT m.id, m.doc_no AS "docNo", m.status, m.version, '' AS "branchId", '0' AS amount, NULL AS "partyId", m.name AS "partyName", m.created_by AS "createdBy", m.process_snapshot_id AS "snapshotId",
                    json_build_object('action', m.action, 'before', m.before, 'after', m.after, 'fields', m.fields, 'what', m.what) AS master FROM master_change m WHERE m.company_id=$1 AND m.kind='supplier' AND m.id = ANY($2)`,
  item: `SELECT m.id, m.doc_no AS "docNo", m.status, m.version, '' AS "branchId", '0' AS amount, NULL AS "partyId", m.name AS "partyName", m.created_by AS "createdBy", m.process_snapshot_id AS "snapshotId",
                    json_build_object('action', m.action, 'before', m.before, 'after', m.after, 'fields', m.fields, 'what', m.what) AS master FROM master_change m WHERE m.company_id=$1 AND m.kind='item' AND m.id = ANY($2)`,
  // valued like a transfer: at average cost, or the standard cost where nothing was bought yet
  material_request: `SELECT m.id, m.doc_no AS "docNo", lower(m.status) AS status, m.version, m.branch_id AS "branchId",
                    COALESCE((SELECT sum(l.qty * COALESCE(NULLIF(ic.avg_cost,0), i.std_cost)) FROM material_request_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
                               LEFT JOIN item_cost ic ON ic.company_id=l.company_id AND ic.sku=l.sku WHERE l.company_id=m.company_id AND l.mr_id=m.id), 0)::numeric(18,2) AS amount,
                    NULL AS "partyId", m.purpose AS "partyName", m.requested_by AS "createdBy", m.process_snapshot_id AS "snapshotId"
               FROM material_request m WHERE m.company_id=$1 AND m.id = ANY($2)`,
  // a run covers every branch, so it has none; its value is what is paid out
  payroll: `SELECT r.id, r.doc_no AS "docNo", lower(r.status) AS status, r.version, '' AS "branchId", COALESCE((SELECT sum(l.net) FROM payroll_line l WHERE l.company_id=r.company_id AND l.run_id=r.id), 0)::numeric(18,2) AS amount,
                    NULL AS "partyId", to_char(to_date(r.month,'YYYY-MM'),'FMMonth YYYY') AS "partyName", r.created_by AS "createdBy", r.process_snapshot_id AS "snapshotId"
               FROM payroll_run r WHERE r.company_id=$1 AND r.id = ANY($2)`,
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
export async function docRows(tx: Tx, companyId: string, docType: DocType, ids: string[]): Promise<Map<string, DocRow>> {
  const out = new Map<string, DocRow>()
  if (ids.length) for (const r of (await tx.query<DocRow>(isPostingDoc(docType) ? DRAFT_SQL : DOC_SQL[docType], [companyId, ids])).rows) out.set(r.id, r)
  return out
}

/** What the rules can look at on a document: its total, discounts, margin, item categories and the customer's credit. */
export async function factsOf(tx: Tx, companyId: string, docType: DocType, d: DocRow, wantCredit: boolean, uses: Set<FieldId> = new Set(), makerId?: string): Promise<Facts> {
  const f: Facts = { amount: Number(d.amount), maxDiscountPct: 0, minMarginPct: null, overCreditLimit: false, categories: [], branchId: d.branchId, serviceOnly: false, cashSale: false }
  if (d.posted) {
    await postedFacts(tx, companyId, docType, d, d.posted, wantCredit, f)
  } else if (docType === 'quotation' || docType === 'sales_order') {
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
  } else if (isMaster(docType)) {
    f.categories = docType === 'item' && d.master?.after.category ? [String(d.master.after.category)] : []
  } else if (docType === 'material_request') {
    f.categories = (await tx.query<{ category: string }>(`SELECT DISTINCT i.category FROM material_request_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.mr_id=$2 AND i.category <> ''`, [companyId, d.id])).rows.map(r => r.category)
  } else if (docType === 'purchase_order') {
    f.categories = (await tx.query<{ category: string }>(`SELECT DISTINCT i.category FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.po_id=$2 AND i.category <> ''`, [companyId, d.id])).rows.map(r => r.category)
  } else if (docType === 'sales_return' || docType === 'purchase_return') {
    const r = (await tx.query<{ categories: string[]; warranty: boolean }>('SELECT categories, warranty FROM return_request WHERE company_id=$1 AND id=$2', [companyId, d.id])).rows[0]
    f.categories = r?.categories ?? []
    f.warrantyCase = !!r?.warranty
  } else {
    f.categories = (await tx.query<{ category: string }>(`SELECT DISTINCT i.category FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.transfer_id=$2 AND i.category <> ''`, [companyId, d.id])).rows.map(r => r.category)
  }
  if (uses.size) await moreFacts(tx, companyId, docType, d, uses, makerId ?? d.createdBy, f)
  if (uses.size && isMaster(docType) && d.master) {
    Object.assign(f.more!, masterFacts(docType, d.master))
    const g = d.master.after.customerGroupId as string | null | undefined
    f.more!.partyGroup = g ? [g] : []
    if (g && uses.has('partyGroup')) f.labels![g] = (await tx.query<{ name: string }>('SELECT name FROM customer_group WHERE company_id=$1 AND id=$2', [companyId, g])).rows[0]?.name ?? g
  }
  return f
}

/** The same facts of a document that is being posted, from its posted lines. */
async function postedFacts(tx: Tx, companyId: string, docType: DocType, d: DocRow, x: NonNullable<DocRow['posted']>, wantCredit: boolean, f: Facts) {
  const skus = [...new Set(x.lines.map(l => l.sku).filter(Boolean))]
  const items = new Map((skus.length ? (await tx.query<{ sku: string; category: string; kind: string; cost: string }>(
    `SELECT i.sku, i.category, i.kind, COALESCE(NULLIF(ic.avg_cost,0), i.std_cost) AS cost FROM item i LEFT JOIN item_cost ic ON ic.company_id=i.company_id AND ic.sku=i.sku WHERE i.company_id=$1 AND i.sku = ANY($2)`, [companyId, skus])).rows : []).map(i => [i.sku, i]))
  f.categories = [...new Set([...items.values()].map(i => i.category).filter(Boolean))]
  if (docType !== 'invoice') return
  f.cashSale = (await tx.query<{ t: string }>('SELECT sale_type AS t FROM sales_invoice WHERE company_id=$1 AND id=$2', [companyId, d.id])).rows[0]?.t === 'cash'
  f.serviceOnly = x.lines.length > 0 && x.lines.every(l => items.get(l.sku)?.kind !== 'stock')
  for (const l of x.lines) {
    const gross = Number(l.qty) * Number(l.unitPrice), net = Number(l.net), it = items.get(l.sku)
    if (gross > 0) f.maxDiscountPct = Math.max(f.maxDiscountPct, Number(l.discount) / gross * 100)
    if (it?.kind === 'stock' && net > 0) { const m = (net - Number(l.qty) * Number(it.cost)) / net * 100; f.minMarginPct = f.minMarginPct === null ? m : Math.min(f.minMarginPct, m) }
  }
  if (wantCredit && d.partyId) {
    const c = (await tx.query<{ credit_limit: string; on_stop: boolean }>(`SELECT credit_limit, on_stop FROM party WHERE company_id=$1 AND id=$2`, [companyId, d.partyId])).rows[0]
    const { exposure } = await import('../routes/sales.js')
    // the invoice is posted by now, so it is in what the customer owes already
    f.overCreditLimit = !!c && (c.on_stop || (!D(c.credit_limit).isZero() && (await exposure(tx, companyId, d.partyId)).gt(c.credit_limit)))
  }
}

/** Documents that went ahead, by party and by when that was: confirmed for an order, posted or made for the rest. Not by the date typed
 *  on them, so another date does not take one out. */
const WENT = (entity: string) => `(SELECT max(a.at) FROM audit_log a WHERE a.company_id=x.company_id AND a.entity='${entity}' AND a.entity_id=x.id AND a.action='confirm')`
/** A payment that was reversed (typed wrong, bounced) was never made; money a supplier holds from a return (no bank account on it) is not a payment either. */
const NOT_REVERSED = ` AND NOT EXISTS (SELECT 1 FROM settlement_reversal r WHERE r.company_id=x.company_id AND r.source_id=x.id)`
const RECENT: Partial<Record<DocType, string>> = {
  sales_order: `SELECT x.id, x.total AS amount, COALESCE(${WENT('sales_order')}, x.doc_date) AS at FROM sales_order x WHERE x.company_id=$1 AND x.customer_id=$2 AND x.status NOT IN ('draft','cancelled')`,
  purchase_order: `SELECT x.id, x.total AS amount, COALESCE(${WENT('purchase_order')}, x.created_at) AS at FROM purchase_order x WHERE x.company_id=$1 AND x.supplier_id=$2 AND x.status NOT IN ('draft','cancelled')`,
  invoice: `SELECT x.id, x.total AS amount, x.posted_at AS at FROM sales_invoice x WHERE x.company_id=$1 AND x.customer_id=$2 AND NOT x.opening`,
  bill: `SELECT x.id, x.total AS amount, x.posted_at AS at FROM purchase_bill x WHERE x.company_id=$1 AND x.supplier_id=$2 AND NOT x.opening`,
  supplier_payment: `SELECT x.id, x.amount, x.posted_at AS at FROM supplier_payment x WHERE x.company_id=$1 AND x.supplier_id=$2${NOT_REVERSED}
      UNION ALL SELECT x.id, x.amount, x.posted_at FROM party_advance x WHERE x.company_id=$1 AND x.party_id=$2 AND x.kind='supplier' AND x.bank_account <> ''${NOT_REVERSED}`,
  expense_claim: `SELECT x.id, x.total AS amount, x.created_at AS at FROM expense_claim x WHERE x.company_id=$1 AND x.emp_id=$2 AND lower(x.status) NOT IN ('draft','rejected','cancelled')`,
}
/** Over which numbers of days these rules look back. */
export const daysOf = (rules: ApprovalRule[]) => [...new Set(rules.filter(r => r.active).flatMap(r => testsOf(r.when)).flatMap(t => t.field === 'recentTotal' ? [t.days ?? 1] : []))]
/** Read the totals over days that these rules ask about. Every branch counts, as the limit is about the customer, supplier or employee. */
export async function addTotals(tx: Tx, companyId: string, docType: DocType, d: DocRow, rules: ApprovalRule[], f: Facts) {
  const days = daysOf(rules), sql = RECENT[docType]
  if (!days.length || !sql || !d.partyId) return
  const rows = (await tx.query<{ days: number; total: string; n: number }>(
    `SELECT k.days, COALESCE(sum(z.amount),0)::text AS total, count(z.id)::int AS n FROM unnest($4::int[]) AS k(days)
       LEFT JOIN (${sql}) z ON z.id <> $3 AND (z.at AT TIME ZONE 'Asia/Dubai')::date > $5::date - k.days GROUP BY k.days`, [companyId, d.partyId, d.id, days, today()])).rows
  const by = new Map(rows.map(r => [r.days, { total: D(r.total).plus(d.amount).toNumber(), count: r.n + 1 }]))
  f.recent = n => by.get(n) ?? null
}
/** Two of them confirmed at the same moment must see each other: the second waits until the first is saved. */
export async function oneByOne(tx: Tx, companyId: string, docType: DocType, d: DocRow, def: Def) {
  if (d.partyId && daysOf(def.approvals.filter(r => r.gate === GATES[docType].gate)).length) await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 195))`, [`${companyId}|${docType}|${d.partyId}`])
}

/** The facts only grouped conditions use, each read only when a rule asks for it. */
async function moreFacts(tx: Tx, companyId: string, docType: DocType, d: DocRow, uses: Set<FieldId>, makerId: string | null, f: Facts) {
  const more: NonNullable<Facts['more']> = {}, labels: Record<string, string> = {}
  const want = (...ids: FieldId[]) => ids.some(x => uses.has(x))
  if (want('creditDays', 'party', 'partyGroup') && d.partyId) {
    const p = (await tx.query<{ name: string; credit_days: number | null; gid: string | null; gname: string | null }>(
      `SELECT p.name, p.credit_days, g.id AS gid, g.name AS gname FROM party p LEFT JOIN customer_group g ON g.company_id=p.company_id AND g.id=p.customer_group_id WHERE p.company_id=$1 AND p.id=$2`, [companyId, d.partyId])).rows[0]
    if (p) { more.creditDays = p.credit_days; more.party = [d.partyId]; labels[d.partyId] = p.name; more.partyGroup = p.gid ? [p.gid] : []; if (p.gid) labels[p.gid] = p.gname ?? p.gid }
  }
  if (want('newParty') && d.partyId) {
    const t = docType === 'purchase_order' || docType === 'purchase_return' || d.posted?.supplier ? 'purchase_bill WHERE company_id=$1 AND supplier_id=$2' : 'sales_invoice WHERE company_id=$1 AND customer_id=$2'
    // an invoice or bill being posted does not count as an earlier one
    more.newParty = !(await tx.query(`SELECT 1 FROM ${t} AND id <> $3 LIMIT 1`, [companyId, d.partyId, d.id])).rowCount
  }
  if (want('warehouse', 'currency') && docType !== 'sales_return' && docType !== 'purchase_return') {
    const col = docType === 'transfer' ? `from_wh AS wh, 'AED' AS currency` : docType === 'material_request' ? `wh, 'AED' AS currency` : 'wh, currency'
    const x = d.posted ? { wh: d.posted.wh, currency: d.posted.currency, name: d.posted.wh ? (await tx.query<{ name: string }>('SELECT name FROM warehouse WHERE company_id=$1 AND id=$2', [companyId, d.posted.wh])).rows[0]?.name ?? null : null }
      : (await tx.query<{ wh: string | null; currency: string | null; name: string | null }>(`SELECT x.*, w.name FROM (SELECT ${col} FROM ${GATES[docType].table} WHERE company_id=$1 AND id=$2) x LEFT JOIN warehouse w ON w.company_id=$1 AND w.id=x.wh`, [companyId, d.id])).rows[0]
    more.warehouse = x?.wh ? [x.wh] : []; if (x?.wh) labels[x.wh] = x.name ?? x.wh
    more.currency = x?.currency ? [x.currency] : ['AED']
  }
  if (docType === 'bill' && want('billPriceOver', 'billAhead', 'billOffOrder')) Object.assign(more, await billMatch(tx, companyId, d.id))
  if ((docType === 'bill' || docType === 'journal') && want('budgetUsed')) more.budgetUsed = await budgetUsed(tx, companyId, docType, d.id)
  if (want('department', 'makerRole') && makerId) {
    const u = (await tx.query<{ department: string; role_id: string; role: string }>('SELECT u.department, u.role_id, r.name AS role FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2', [companyId, makerId])).rows[0]
    more.department = u?.department ? [u.department] : []; more.makerRole = u ? [u.role_id] : []; if (u) labels[u.role_id] = u.role
  }
  const staff = d.posted?.staff
  if (staff) { more.leaveDays = staff.leaveDays; more.leaveType = staff.leaveType ? [staff.leaveType] : []; more.empDepartment = staff.department ? [staff.department] : [] }
  f.more = more; f.labels = labels
}

/** A posted supplier bill against its purchase order and its goods receipts. */
async function billMatch(tx: Tx, companyId: string, billId: string): Promise<Pick<NonNullable<Facts['more']>, 'billPriceOver' | 'billAhead' | 'billOffOrder'>> {
  const lines = (await tx.query<{ qty: string; net: string; po_qty: string | null; po_net: string | null; ahead: boolean | null }>(
    `SELECT l.qty, l.net, o.qty AS po_qty, o.net AS po_net, o.billed_qty > o.received_qty - o.return_unbilled_qty AS ahead
       FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
       LEFT JOIN purchase_order_line o ON o.company_id=l.company_id AND o.po_id=COALESCE(l.po_id, b.po_id) AND o.line_no=l.po_line_no
      WHERE l.company_id=$1 AND l.bill_id=$2`, [companyId, billId])).rows
  const ordered = lines.filter(l => l.po_qty !== null)
  let over: number | null = ordered.length ? 0 : null
  for (const l of ordered) {
    const should = D(l.po_net!).mul(l.qty).div(l.po_qty!), more = D(l.net).minus(should)
    // the order keeps its unit price to four decimals, so a few fils on a large quantity are rounding and not a higher price
    if (more.lte(D(l.qty).mul('0.00005').plus('0.01'))) continue
    over = Math.max(over!, should.isZero() ? 100 : more.div(should).mul(100).toNumber())
  }
  return { billPriceOver: over, billAhead: ordered.some(l => !!l.ahead), billOffOrder: lines.some(l => l.po_qty === null) }
}

/**
 * How much of the year's budget is used once this document is in, in percent: the highest over the expense accounts it adds to,
 * for the whole company and for each cost centre that has a budget of its own. Null when none of them has a budget.
 */
async function budgetUsed(tx: Tx, companyId: string, docType: 'bill' | 'journal', id: string): Promise<number | null> {
  // a budget is set on a cost centre or on a branch; a line without a cost centre belongs to its branch
  const CC = `(b.cc = l.cost_centre OR (l.cost_centre IS NULL AND b.cc = l.branch_id) OR EXISTS (SELECT 1 FROM branch r WHERE r.company_id=b.company_id AND r.id=b.cc AND upper(r.code)=l.cost_centre))`
  const r = (await tx.query<{ used: string | null }>(
    `WITH doc AS (SELECT j.id, to_char(j.journal_date, 'YYYY') AS year FROM journal j WHERE j.company_id=$1 AND ${docType === 'journal' ? 'j.id' : 'j.source_id'}=$2),
      mine AS (SELECT d.year, l.account, l.cost_centre, l.branch_id, l.debit - l.credit AS net FROM doc d JOIN journal_line l ON l.company_id=$1 AND l.journal_id=d.id
                 JOIN account a ON a.company_id=l.company_id AND a.code=l.account AND a.type='Expense'),
      spent AS (SELECT to_char(j.journal_date, 'YYYY') AS year, l.account, l.cost_centre, l.branch_id, sum(l.debit - l.credit) AS net FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
                 WHERE j.company_id=$1 AND j.journal_date >= (SELECT min(year) || '-01-01' FROM doc)::date AND j.journal_date <= (SELECT max(year) || '-12-31' FROM doc)::date
                   AND l.account IN (SELECT account FROM mine) GROUP BY 1, 2, 3, 4),
      whole AS (SELECT m.year, m.account, (SELECT sum(b.amount) FROM budget b WHERE b.company_id=$1 AND b.year=m.year AND b.account=m.account) AS budget,
                  (SELECT sum(l.net) FROM spent l WHERE l.year=m.year AND l.account=m.account) AS spent
                 FROM mine m GROUP BY m.year, m.account HAVING sum(m.net) > 0),
      part AS (SELECT b.amount AS budget, (SELECT sum(l.net) FROM spent l WHERE l.year=b.year AND l.account=b.account AND ${CC}) AS spent
                 FROM budget b WHERE b.company_id=$1 AND b.cc <> 'all' AND (SELECT sum(l.net) FROM mine l WHERE l.year=b.year AND l.account=b.account AND ${CC}) > 0)
      SELECT max(spent * 100 / budget)::text AS used FROM (SELECT budget, spent FROM whole UNION ALL SELECT budget, spent FROM part) x WHERE budget > 0`, [companyId, id])).rows[0]
  return r?.used == null ? null : Number(r.used)
}

/* ---- who fills which place on a level -------------------------------------------------------------------- */
/** Where a request is, who sent it and, for a claim or a leave request, the employee it is about. */
export type At = Pick<Req, 'branch_id' | 'requested_by'> & Partial<Pick<Req, 'about'>>
/** The person in a position for this request, or null when nobody is set. */
export function inPosition(pos: Position, req: At, n: Names): string | null {
  const maker = n.users.get(req.requested_by)
  if (pos === 'branch_manager') return n.branchManagers.get(req.branch_id) ?? null
  if (req.about) {
    // a claim or a leave request is entered by HR for someone else: its managers are the employee's, not those of HR
    const { userId, department } = req.about, head = department ? n.heads.get(department.toLowerCase()) ?? null : null
    if (pos === 'department_head') return head
    // an employee who does not sign in, or has no manager set: the head of their department, then the manager of their branch
    return [userId ? n.users.get(userId)?.managerId : null, head, n.branchManagers.get(req.branch_id)].find(x => x && x !== userId) ?? null
  }
  if (pos === 'reporting_manager') return maker?.managerId ?? null
  return maker?.department ? n.heads.get(maker.department.toLowerCase()) ?? null : null
}
/** Every place a level names: role:finance, user:arjun, position:branch_manager, group:g1. */
const placesOf = (l: Level) => [...l.roles.map(x => `role:${x}`), ...l.users.map(x => `user:${x}`), ...(l.positions ?? []).map(x => `position:${x}`), ...(l.groups ?? []).map(x => `group:${x}`)]
/** The places of a level this user fills. */
function placesFor(l: Level, req: At, n: Names, id: string): string[] {
  const role = n.users.get(id)?.roleId
  return placesOf(l).filter(x => { const [k, v] = [x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]
    return k === 'role' ? role === v : k === 'user' ? id === v : k === 'group' ? !!n.groups.get(v)?.members.includes(id) : inPosition(v as Position, req, n) === id })
}
/** People who approved another level of this request, before this one or beside it (the one who pressed, and the one they acted for). */
const earlier = (req: Req, steps: Step[]) => new Set(steps.filter(s => s.request_id === req.id && s.level_no !== req.current_level && s.decision === 'approved').flatMap(s => s.acting_for ? [s.approver_id, s.acting_for] : [s.approver_id]))
/** One decision is enough for the whole level: an escalation, a reassignment, or an Owner standing in for a level nobody can decide. */
const forAll = (slots: string[]) => slots.some(x => x === 'escalation' || x === 'owner' || x === 'reassigned')

/** The places of an "all" level filled by the approvals so far. */
function filledPlaces(req: Req, n: Names, dels: Delegation[], steps: Step[]): Set<string> {
  const level = req.rule.levels[req.current_level - 1]!
  const now = approvers(req, n, dels, steps)
  const out = new Set<string>()
  for (const s of steps) if (s.request_id === req.id && s.level_no === req.current_level && s.decision === 'approved') {
    const id = s.acting_for ?? s.approver_id
    for (const x of [...placesFor(level, req, n, id), ...(now.get(id)?.slots ?? [])]) out.add(x)
  }
  return out
}

/** On a level where everyone named must approve: is one of this user's places still open? (One Finance user approving fills the Finance place.) */
export function stillOpen(req: Req, n: Names, dels: Delegation[], slots: string[], steps: Step[]): boolean {
  const level = req.rule.levels[req.current_level - 1]
  if (!level || level.need !== 'all' || forAll(slots)) return true
  const filled = filledPlaces(req, n, dels, steps)
  return slots.some(x => !filled.has(x))
}

export interface Names { roles: Map<string, { name: string; perms: Perms }>; users: Map<string, { name: string; email: string; roleId: string; active: boolean; allBranches: boolean; branches: string[]; managerId: string | null; department: string }>; branches: Map<string, string>
  branchManagers: Map<string, string>; heads: Map<string, string>; groups: Map<string, { name: string; members: string[] }>
  /** working hours and holidays, for late time and reminders */ calendars: Calendars }
export async function names(tx: Tx, companyId: string): Promise<Names> {
  const roles = new Map((await tx.query<{ id: string; name: string; perms: Perms }>('SELECT id, name, perms FROM role WHERE company_id=$1', [companyId])).rows.map(r => [r.id, { name: r.name, perms: r.perms }]))
  const users = new Map((await tx.query<{ id: string; name: string; email: string | null; role_id: string; active: boolean; all_branches: boolean; branches: string[] | null; manager_user_id: string | null; department: string }>(
    `SELECT u.id, u.name, u.email, u.role_id, u.active, u.all_branches, u.manager_user_id, u.department, (SELECT array_agg(b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id) AS branches
       FROM app_user u WHERE u.company_id=$1`, [companyId])).rows.map(u => [u.id, { name: u.name, email: u.email ?? '', roleId: u.role_id, active: u.active, allBranches: u.all_branches, branches: u.branches ?? [], managerId: u.manager_user_id, department: u.department }]))
  const br = (await tx.query<{ id: string; name: string; manager_user_id: string | null }>('SELECT id, name, manager_user_id FROM branch WHERE company_id=$1', [companyId])).rows
  const heads = new Map((await tx.query<{ department: string; user_id: string }>('SELECT department, user_id FROM department_head WHERE company_id=$1', [companyId])).rows.map(h => [h.department.toLowerCase(), h.user_id]))
  const groups = new Map((await tx.query<{ id: string; name: string; members: string[] | null }>(
    `SELECT g.id, g.name, (SELECT array_agg(m.user_id) FROM approver_group_member m WHERE m.company_id=g.company_id AND m.group_id=g.id) AS members FROM approver_group g WHERE g.company_id=$1`, [companyId])).rows.map(g => [g.id, { name: g.name, members: g.members ?? [] }]))
  return { roles, users, branches: new Map(br.map(b => [b.id, b.name])), branchManagers: new Map(br.filter(b => b.manager_user_id).map(b => [b.id, b.manager_user_id!])), heads, groups, calendars: await calendars(tx, companyId) }
}

/** What the conditions of these rules ask about, so that only those facts are read. */
export const usesOf = (rules: ApprovalRule[]) => new Set(rules.flatMap(r => testsOf(r.when)).map(t => t.field))
/** Who approves when the credit limit is set to "send for approval" and no rule of the company's own covers it: roles that post in Finance. */
export function creditRule(n: Names): ApprovalRule {
  const roles = [...n.roles].filter(([, r]) => r.perms.finance?.includes('post')).map(([id]) => id)
  return { id: 'credit-limit', name: 'Customer over credit limit', gate: GATES.sales_order.gate, active: true, conditions: { overCreditLimit: true }, levels: [{ name: 'Finance', need: 'any', roles: roles.length ? roles : ['owner'], users: [] }] }
}

/** Documents valued at cost, or by what people earn, which not everyone may see: their value is not told in a reason or a message. */
export const VALUE_HIDDEN: DocType[] = ['stock_entry', 'material_request', 'payroll']
/** Whose document it is for the rules. Payroll is looked at by Finance too, but it is always the one HR prepared. */
const makerOf = (docType: DocType, d: Pick<DocRow, 'createdBy'>, userId: string) => docType === 'payroll' ? d.createdBy ?? userId : userId
export const noValue = (reason: string) => reason.replace(/(^|[ (])total AED [\d,.]+ is /g, '$1value is ')

/** The first rule of the document's setup that holds for it, with the reasons in words; null when it needs no approval. */
export async function ruleFor(tx: Tx, companyId: string, docType: DocType, d: DocRow, def: Def, n: Names, makerId?: string): Promise<{ rule: ApprovalRule; reasons: string[]; facts: Facts } | null> {
  const gate = GATES[docType].gate
  const rules = def.approvals.filter(r => r.active && r.gate === gate)
  const creditMode = docType === 'sales_order' && def.rules.creditLimit === 'approval'
  if (!rules.length && !creditMode) return null
  const uses = usesOf(rules)
  const wantCredit = creditMode || rules.some(r => r.conditions.overCreditLimit) || uses.has('overCreditLimit')
  const facts = await factsOf(tx, companyId, docType, d, wantCredit, uses, makerId)
  await addTotals(tx, companyId, docType, d, rules, facts)
  const bn = (id: string) => n.branches.get(id) ?? id
  // a new phone number or address waits only where a rule asks for that by name
  const minor = !!d.master && d.master.what.every(x => x === 'other')
  for (const rule of rules) {
    if (minor && !testsOf(rule.when).some(t => t.field === 'masterWhat')) continue
    const m = ruleHolds(rule, facts, bn)
    if (m.ok) {
      const reasons = VALUE_HIDDEN.includes(docType) ? m.reasons.map(noValue) : [...m.reasons]
      if (creditMode && facts.overCreditLimit && !reasons.includes('the customer is over their credit limit')) reasons.push('the customer is over their credit limit')
      return { rule, reasons: reasons.length ? reasons : [isMaster(docType) ? `${d.master?.action === 'change' ? 'every important change to' : 'every new'} ${docType} needs approval` : 'every ' + GATES[docType].doc.toLowerCase() + ' needs approval'], facts }
    }
  }
  if (creditMode && facts.overCreditLimit) return { rule: creditRule(n), reasons: ['the customer is over their credit limit'], facts }
  return null
}

/** The approvers of a level in words. With `at` (the document's branch and who sent it), a position names its person. */
export function levelName(l: Level, n: Names, at?: At & { reassigned_to?: string | null }): string {
  if (at?.reassigned_to) return n.users.get(at.reassigned_to)?.name ?? 'a colleague'
  if (l.name) return l.name
  const who = levelWho(l, n, at)
  return l.need === 'min' && l.min ? `${l.min} of ${who.join(', ')}` : who.join(l.need === 'all' ? ' and ' : ' or ')
}
export const levelWho = (l: Level, n: Names, at?: At) => [
  ...(l.positions ?? []).map(x => { const label = POSITIONS.find(q => q.id === x)?.label ?? x; if (!at) return label; const id = inPosition(x, at, n); return id && n.users.get(id)?.active ? `${label} (${n.users.get(id)!.name})` : `${label} (not set: the Owner decides)` }),
  ...l.roles.map(r => n.roles.get(r)?.name ?? r), ...(l.groups ?? []).map(g => n.groups.get(g)?.name ?? 'a former group'), ...l.users.map(u => n.users.get(u)?.name ?? u)]

export interface Req { id: string; doc_type: DocType; doc_id: string; doc_no: string; doc_version: number; gate: string; branch_id: string; party_name: string; amount: string; rule: ApprovalRule; reasons: string[]; status: string; current_level: number
  level_started_at: Date; escalated: boolean; note: string; requested_by: string; requested_at: Date; decided_at: Date | null; reassigned_to: string | null; content_hash?: string | null
  /** the employee a claim or a leave request is about (their user, when they have one) */ about?: { userId: string | null; department: string } | null
  /** Where approvals run at the same time: what each of them has reached, by level number (see sidesOf). */ sides?: Record<string, SideState>
  /** Reminders sent, by level number; a count is good only for the moment its approval started to wait. */ reminders?: Record<string, { n: number; since: string }> }
interface SideState { done?: boolean; escalated?: boolean; reassigned?: string | null; since?: string }
/** One of the approvals a request waits for now, as a request that waits for it alone. */
export type Side = Req & { done?: boolean }

/** The step a level belongs to: its place among the steps (from 1), the level numbers in it, and how many steps there are. */
const stageOf = (rule: ApprovalRule, level: number) => { const all = stagesOf(rule.levels), at = Math.max(0, all.findIndex(s => s.includes(level))); return { no: at + 1, of: all.length, levels: all[at] ?? [level] } }
/**
 * The approvals a request waits for now. One at a time is the request itself; where some are asked at the same time, each has
 * its own approvers, late time and reassignment, so everything below works on one of them as if it were the only one.
 */
export function sidesOf(req: Req): Side[] {
  const at = stageOf(req.rule, req.current_level)
  if (at.levels.length < 2) return [req]
  return at.levels.map(no => { const s = req.sides?.[no] ?? {}; return { ...req, current_level: no, done: !!s.done, escalated: !!s.escalated, reassigned_to: s.reassigned ?? null, level_started_at: s.since ? new Date(s.since) : req.level_started_at } })
}
const openSides = (req: Req) => sidesOf(req).filter(s => !s.done)
const keepSide = async (tx: Tx, companyId: string, req: Req, no: number, patch: SideState) => {
  req.sides = { ...(req.sides ?? {}), [no]: { ...(req.sides?.[no] ?? {}), ...patch } }
  await tx.query('UPDATE approval_request SET sides=$3 WHERE company_id=$1 AND id=$2', [companyId, req.id, JSON.stringify(req.sides)])
}
/** Names joined in words; "and also" where a name itself holds an "or" or "and". */
const together = (names: string[]) => names.join(names.some(x => / (or|and|of) /.test(x)) ? ' and also ' : ' and ')
/** Who the first step of a rule waits for. */
export const firstWho = (rule: ApprovalRule, n: Names, at: At) => together(stagesOf(rule.levels)[0]!.map(no => levelName(rule.levels[no - 1]!, n, at)))
const waitsFor = (req: Req, n: Names) => together(openSides(req).map(s => levelName(s.rule.levels[s.current_level - 1]!, n, s)))
/** Everyone who may decide something this request waits for now. */
export const allApprovers = (req: Req, n: Names, dels: Delegation[], steps: Step[] = []) => [...new Set(openSides(req).flatMap(s => [...approvers(s, n, dels, steps).keys()]))]
/**
 * What this user may decide now. Where a different person is needed at each level, one decision counts for one approval only:
 * the one they are named on before one they only stand in for, and then the one with the fewest others.
 */
export function mine(req: Req, n: Names, dels: Delegation[], steps: Step[], userId: string): { side: Side; slots: string[]; actingFor: string | null }[] {
  if (req.status !== 'pending') return []
  const out = openSides(req).map(side => { const all = approvers(side, n, dels, steps); return { side, all: all.size, me: all.get(userId) } })
    .filter(x => x.me && !steps.some(s => s.request_id === req.id && s.level_no === x.side.current_level && s.approver_id === userId) && stillOpen(x.side, n, dels, x.me.slots, steps))
    .map(x => ({ side: x.side, slots: x.me!.slots, actingFor: x.me!.actingFor, all: x.all }))
  const stand = (x: { slots: string[]; actingFor: string | null }) => (x.slots.includes('owner') ? 2 : 0) + (x.actingFor ? 1 : 0)
  return req.rule.separate ? out.sort((a, b) => stand(a) - stand(b) || a.all - b.all || a.side.current_level - b.side.current_level).slice(0, 1) : out
}
export interface Step { request_id: string; level_no: number; approver_id: string; acting_for: string | null; decision: string; reason: string; at: Date }

export async function latestRequests(tx: Tx, companyId: string, docType: DocType, ids: string[]): Promise<Map<string, Req>> {
  const out = new Map<string, Req>()
  if (!ids.length) return out
  for (const r of (await tx.query<Req>(`SELECT DISTINCT ON (doc_id) * FROM approval_request WHERE company_id=$1 AND doc_type=$2 AND doc_id = ANY($3) ORDER BY doc_id, requested_at DESC, id`, [companyId, docType, ids])).rows) out.set(r.doc_id, r)
  return out
}
interface Delegation { user_id: string; delegate_id: string }
export async function delegations(tx: Tx, companyId: string): Promise<Delegation[]> {
  return (await tx.query<{ user_id: string; delegate_id: string }>(`SELECT user_id, delegate_id FROM approval_delegate WHERE company_id=$1 AND active AND from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date AND to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date`, [companyId])).rows
}

/**
 * Who may decide the current level of a request: users in the level's roles, groups or positions or named on it, who can
 * see the document's branch, never the person who raised it (unless the Owner, where the rule lets them); the person it
 * was reassigned to, alone; the escalation role or user once the level has escalated; and the delegate of any of them who
 * is away. A place nobody can fill goes to the Owners, and so does a level nobody can decide.
 */
export function approvers(req: Req, n: Names, dels: Delegation[], steps: Step[] = []): Map<string, { slots: string[]; actingFor: string | null }> {
  const level = req.rule.levels[req.current_level - 1]
  const out = new Map<string, { slots: string[]; actingFor: string | null }>()
  if (!level) return out
  const before = req.rule.separate ? earlier(req, steps) : new Set<string>()
  const isOwner = (id: string) => n.users.get(id)?.roleId === 'owner'
  // whose own document it is: the person who sent it, and the employee it is about
  const own = (id: string) => id === req.requested_by || (!!req.about?.userId && id === req.about.userId)
  const okUser = (id: string) => { const u = n.users.get(id); return !!u && u.active && (isMaster(req.doc_type) || u.allBranches || u.branches.includes(req.branch_id)) && !before.has(id) && (!own(id) || (isOwner(id) && req.rule.ownerSelf !== false)) }
  // Owners who can stand in: not the sender or an earlier approver where the rule keeps them apart, unless there is no other
  const all = [...n.users].filter(([id, u]) => u.active && isOwner(id)).map(([id]) => id)
  const apart = all.filter(id => !before.has(id) && (!own(id) || req.rule.ownerSelf !== false))
  const owners = apart.length ? apart : all
  const direct = new Map<string, string[]>()
  const give = (id: string, slot: string) => { const had = direct.get(id) ?? []; if (!had.includes(slot)) direct.set(id, [...had, slot]) }
  const moved = req.reassigned_to && okUser(req.reassigned_to) ? req.reassigned_to : null
  if (moved) give(moved, 'reassigned')
  else {
    for (const id of n.users.keys()) if (okUser(id)) for (const x of placesFor(level, req, n, id)) give(id, x)
    if (direct.size && level.need === 'all') for (const x of placesOf(level)) if (![...direct.values()].some(v => v.includes(x))) for (const o of owners) give(o, x)
    if (direct.size && level.need === 'min' && direct.size < (level.min ?? 1)) for (const o of owners) give(o, 'extra')
  }
  if (req.escalated) {
    for (const [id, u] of n.users) if (level.escalateToRole && u.roleId === level.escalateToRole && okUser(id)) give(id, 'escalation')
    if (level.escalateToUser && okUser(level.escalateToUser)) give(level.escalateToUser, 'escalation')
  }
  if (!direct.size) for (const id of owners) direct.set(id, ['owner'])
  for (const [id, slots] of direct) out.set(id, { slots, actingFor: null })
  for (const d of dels) {
    const forSlots = direct.get(d.user_id), del = n.users.get(d.delegate_id)
    if (!forSlots || !del?.active || own(d.delegate_id) || before.has(d.delegate_id)) continue
    if (!out.has(d.delegate_id)) out.set(d.delegate_id, { slots: forSlots, actingFor: d.user_id })
  }
  return out
}

export interface ApprovalView {
  /** required: must be sent for approval. pending: waiting. approved / rejected / sent_back: the last decision. */
  status: 'required' | 'pending' | 'approved' | 'rejected' | 'sent_back'
  message: string; rule: string; reasons: string[]; requestId: string | null
  level?: number; levels?: number; waitingFor?: string; since?: string; escalated?: boolean; canDecide?: boolean
  /** when it is late and escalates, where the setup says so and it has not yet */ dueAt?: string
  decidedBy?: string; decisionReason?: string
  /** it uses a customer, supplier or item nobody has approved yet: there is nothing to send for this document itself */ held?: true
  /** Approvals asked at the same time: each of them, and whether it is given. */
  sides?: SideView[]
}
export const heldView = (message: string): ApprovalView => ({ status: 'required', rule: '', reasons: [], requestId: null, message, held: true })
export interface SideView { level: number; who: string; done: boolean; by: string; escalated: boolean; since: string; dueAt?: string }
/** The moment an approval is late, counted in the working hours of the document's branch. Null: no late time, or late already. */
export function lateAt(side: Side, n: Names): Date | null {
  const h = side.rule.levels[side.current_level - 1]?.escalateAfterHours
  return h && !side.done && !side.escalated ? workedUntil(calendarFor(n.calendars, side.branch_id), side.level_started_at, h * 3600_000) : null
}
/** The approvals asked at the same time as each other, for the screens; undefined where one is asked at a time. */
function sideViews(req: Req, n: Names, steps: Step[]): SideView[] | undefined {
  const all = sidesOf(req)
  if (all.length < 2) return undefined
  return all.map(s => ({ level: s.current_level, who: levelName(s.rule.levels[s.current_level - 1]!, n, s), done: !!s.done, escalated: !s.done && s.escalated, since: s.level_started_at.toISOString(), ...(lateAt(s, n) ? { dueAt: lateAt(s, n)!.toISOString() } : {}),
    by: [...new Set(steps.filter(x => x.request_id === req.id && x.level_no === s.current_level && x.decision === 'approved').map(x => n.users.get(x.approver_id)?.name ?? ''))].filter(Boolean).join(', ') }))
}

/** "1 of 2 approved so far", on a level that needs a number of people. */
function approvalsSoFar(req: Req, steps: Step[]): string {
  const l = req.rule.levels[req.current_level - 1]
  const got = steps.filter(s => s.request_id === req.id && s.level_no === req.current_level && s.decision === 'approved').length
  return l?.need === 'min' && got ? `, ${got} approved so far` : ''
}
export function view(req: Req, n: Names, steps: Step[], canDecide: boolean): ApprovalView {
  const at = stageOf(req.rule, req.current_level), open = openSides(req), sides = sideViews(req, n, steps)
  const why = req.reasons.join('; ')
  const last = steps.filter(s => s.request_id === req.id).sort((a, b) => +b.at - +a.at)[0]
  const by = last ? `${n.users.get(last.approver_id)?.name ?? 'Someone'}${last.acting_for ? ` for ${n.users.get(last.acting_for)?.name ?? 'a colleague'}` : ''}` : ''
  const base = { rule: req.rule.name, reasons: req.reasons, requestId: req.id, level: at.no, levels: at.of }
  if (req.status === 'pending') {
    const who = req.rule.levels[req.current_level - 1] ? waitsFor(req, n) : 'the Owner', escalated = open.some(s => s.escalated), given = (sides ?? []).filter(s => s.done).map(s => s.who)
    const late = open.map(s => lateAt(s, n)).filter(x => x !== null).sort((a, b) => +a - +b)[0]
    return { ...base, status: 'pending', ...(late ? { dueAt: late.toISOString() } : {}), waitingFor: who, since: new Date(Math.min(...open.map(s => +s.level_started_at))).toISOString(), escalated, canDecide, ...(sides ? { sides } : {}),
      message: `Waiting for ${who} approval – ${why}${at.of > 1 ? ` (level ${at.no} of ${at.of})` : ''}${open.map(s => approvalsSoFar(s, steps)).join('')}${given.length ? `. Already approved: ${given.join(', ')}` : ''}${escalated ? '. Escalated: not decided in time.' : ''}` }
  }
  if (req.status === 'approved') return { ...base, status: 'approved', decidedBy: by, message: `Approved${by ? ` by ${by}` : ''} – ${why}` }
  if (req.status === 'rejected') return { ...base, status: 'rejected', decidedBy: by, decisionReason: last?.reason ?? '', message: `Rejected${by ? ` by ${by}` : ''}: ${last?.reason ?? ''}` }
  return { ...base, status: 'sent_back', decidedBy: by, decisionReason: last?.reason ?? '', message: `Sent back for revision${by ? ` by ${by}` : ''}: ${last?.reason ?? ''}` }
}

type WithActions = { id: string; actions: string[] }
// the gated step waits on a document that is still open: a draft, except a quotation, whose gate (convert) applies once
// it is submitted, Ready to send or Sent (BRD 20 Dec, BR-104/BR-107); a quotation still in draft cannot be converted at all
export const isDraft = (status: string, docType?: DocType) => docType === 'quotation' ? status === 'ready' || status === 'sent' : status === 'draft'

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
  const open = [...rows.values()].filter(d => isDraft(d.status, docType) || d.status === 'draft')
  if (!open.length) return docs
  const held = await heldBy(tx, p.companyId, docType, open.map(d => d.id))
  const reqs = await latestRequests(tx, p.companyId, docType, open.map(d => d.id))
  let n: Names | null = null, dels: { user_id: string; delegate_id: string }[] | null = null, steps: Step[] | null = null
  const out: (T & { approval?: ApprovalView })[] = []
  for (const doc of docs) {
    const d = rows.get(doc.id)
    // one of its customers, suppliers or items is not approved yet: it stays a draft that can be changed, with no next step
    const why = held.get(doc.id)
    if (why) { out.push({ ...doc, actions: doc.actions.filter(a => a !== g.action && a !== 'submit' && a !== 'send'), approval: heldView(why) }); continue }
    if (!d || !isDraft(d.status, docType)) { out.push(doc); continue }
    const def = await snapshotDef(tx, p.companyId, g.flow, d.snapshotId)
    const has = def.approvals.some(r => r.active && r.gate === g.gate) || (docType === 'sales_order' && def.rules.creditLimit === 'approval')
    const req = reqs.get(d.id)
    const live = req && req.doc_version === d.version ? req : null
    if (!has && !live) { out.push(doc); continue }
    n ??= await names(tx, p.companyId)
    if (live && live.status !== 'cancelled' && live.status !== 'withdrawn') {
      dels ??= await delegations(tx, p.companyId)
      steps ??= (await tx.query<Step>(`SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2)`, [p.companyId, [...reqs.values()].map(r => r.id)])).rows
      const canDecide = mine(live, n, dels, steps, p.userId).length > 0
      const v = view(live, n, steps, canDecide)
      if (live.status === 'approved') { out.push({ ...doc, approval: v }); continue }
      if (live.status === 'pending') {
        out.push({ ...doc, actions: [...doc.actions.filter(a => a !== g.action), ...(canDecide ? ['approve', 'reject', 'send_back'] : []), ...(live.requested_by === p.userId ? ['withdraw'] : [])], approval: v })
        continue
      }
      // rejected or sent back: it can be changed and sent again
      const again = await ruleFor(tx, p.companyId, docType, d, def, n, makerOf(docType, d, p.userId))
      if (again) { out.push({ ...doc, actions: doc.actions.map(a => a === g.action ? 'submit_approval' : a), approval: v }); continue }
      out.push({ ...doc, approval: v }); continue
    }
    const hit = await ruleFor(tx, p.companyId, docType, d, def, n, makerOf(docType, d, p.userId))
    if (!hit) { out.push(doc); continue }
    const who = firstWho(hit.rule, n, { branch_id: d.branchId, requested_by: makerOf(docType, d, p.userId) })
    out.push({ ...doc, actions: doc.actions.map(a => a === g.action ? 'submit_approval' : a),
      approval: { status: 'required', rule: hit.rule.name, reasons: hit.reasons, requestId: null, levels: stagesOf(hit.rule.levels).length, waitingFor: who, message: `Needs ${who} approval – ${hit.reasons.join('; ')}` } })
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
  if (need.needs?.held) throw new HttpError(409, need.needs.message, 'not_approved_yet')
  if (need.needs) throw new HttpError(409, need.needs.status === 'pending' ? need.needs.message : `${need.needs.message}. Send it for approval first.`, 'approval_required')
  return need
}
/** As assertGate, without refusing: what the gate needs for this document right now. */
export async function gateState(tx: Tx, p: Principal, docType: DocType, id: string): Promise<{ approved: boolean; creditApproved: boolean; needs?: ApprovalView }> {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return { approved: false, creditApproved: false }
  const d = (await docRows(tx, p.companyId, docType, [id])).get(id)
  if (!d) return { approved: false, creditApproved: false }
  const why = (await heldBy(tx, p.companyId, docType, [id])).get(id)
  if (why) return { approved: false, creditApproved: false, needs: heldView(why) }
  const def = await snapshotDef(tx, p.companyId, GATES[docType].flow, d.snapshotId)
  const req = (await latestRequests(tx, p.companyId, docType, [id])).get(id)
  const live = req && req.doc_version === d.version ? req : null
  const has = def.approvals.some(r => r.active && r.gate === GATES[docType].gate) || (docType === 'sales_order' && def.rules.creditLimit === 'approval')
  if (!has && !live) return { approved: false, creditApproved: false }
  const n = await names(tx, p.companyId)
  await oneByOne(tx, p.companyId, docType, d, def)
  if (live?.status === 'approved') return { approved: true, creditApproved: live.reasons.some(r => r.includes('credit limit')) }
  if (live?.status === 'pending') return { approved: false, creditApproved: false, needs: view(live, n, [], false) }
  const hit = await ruleFor(tx, p.companyId, docType, d, def, n, makerOf(docType, d, p.userId))
  if (!hit) return { approved: false, creditApproved: false }
  const who = firstWho(hit.rule, n, { branch_id: d.branchId, requested_by: makerOf(docType, d, p.userId) })
  return { approved: false, creditApproved: false, needs: { status: 'required', rule: hit.rule.name, reasons: hit.reasons, requestId: null, waitingFor: who, message: `Needs ${who} approval – ${hit.reasons.join('; ')}` } }
}

/* ---- notifications --------------------------------------------------------------------------------------- */
interface Msg { docType?: DocType | string; docId?: string; docNo?: string; title: string; body?: string; makerId?: string | null; approverIds?: string[]; branchId?: string | null; skip?: string }
async function send(tx: Tx, companyId: string, def: Def, event: EventId, m: Msg, n?: Names) {
  let rules = def.notifications.filter(x => x.event === event)
  // a reminder set on an approval always reaches those who must approve, the way they are told of the approval itself, unless
  // the setup says who is reminded
  if (!rules.length && event === 'approval.reminder') rules = [{ event, maker: false, approvers: true, roles: [], users: [], channels: [...new Set(['inapp' as const, ...def.notifications.filter(x => x.event === 'approval.requested' && x.approvers).flatMap(x => x.channels)])] }]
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
    // e-mail goes out from the queue (process/outbox.ts) once the company's email sending is on; someone without an address is told in the app only
    if (channels.has('email') && nn.users.get(userId)!.email) await tx.query(`INSERT INTO notification_outbox (company_id, notification_id, channel, to_address, subject, body) VALUES ($1,$2,'email',$3,$4,$5)`,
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

/** Is this request about something this person's branches see? Customers, suppliers and items belong to every branch. */
export const sees = (p: Principal, r: Pick<Req, 'doc_type' | 'branch_id'>) => isMaster(r.doc_type) || canBranch(p, r.branch_id)

/* ---- approval requests ----------------------------------------------------------------------------------- */
const docLabel = (docType: DocType) => GATES[docType].doc
/** What the history is kept under: a posting document waits as its draft. */
const entityOf = (docType: DocType) => isPostingDoc(docType) ? 'posting_draft' : docType
/** Who and how much, in a message. The value of a stock entry is its cost, which not everyone sees, so it is left out. */
const worth = (docType: DocType, party: string, amount: string) => VALUE_HIDDEN.includes(docType) || NO_AMOUNT.includes(docType) ? party : `${party}, ${money(Number(amount))}`

/** Send a document for approval. Only someone who could take the gated step themselves may ask. */
export async function submit(tx: Tx, p: Principal, docType: DocType, id: string, mayAct: boolean, note: string, ip?: string) {
  // what a posting document needs is only known once it is tried: its draft's Submit does that and sends it (process/posting.ts)
  if (isPostingDoc(docType)) throw conflict('Submit the draft: it is sent for approval if it needs it.')
  const d = (await docRows(tx, p.companyId, docType, [id])).get(id)
  if (!d || !canBranch(p, d.branchId)) throw notFound(docLabel(docType))
  if (!mayAct) throw forbidden(`Your role cannot send this ${docLabel(docType).toLowerCase()} for approval.`)
  if (!isDraft(d.status, docType)) throw conflict(`${d.docNo} is already ${d.status.replace('_', ' ')}.`)
  await requireApproved(tx, p.companyId, docType, [id])
  await tx.query(`SELECT 1 FROM ${GATES[docType].table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])
  const ctx = await loadCtx(tx, p.companyId)
  const def = await snapshotDef(tx, p.companyId, GATES[docType].flow, ctx.plain ? null : d.snapshotId)
  const n = await names(tx, p.companyId)
  const prior = (await latestRequests(tx, p.companyId, docType, [id])).get(id)
  if (prior?.status === 'pending' && prior.doc_version === d.version) throw conflict(view(prior, n, [], false).message)
  if (prior?.status === 'approved' && prior.doc_version === d.version) throw conflict(`${d.docNo} is already approved.`)
  if (prior?.status === 'pending') await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, prior.id])
  const hit = await ruleFor(tx, p.companyId, docType, d, def, n, makerOf(docType, d, p.userId))
  if (!hit) throw conflict(`${d.docNo} does not need approval.`)
  return createRequest(tx, p, docType, d, hit, note, def, n, prior?.status ?? 'none', null, ip)
}

/** Keep the request, tell its approvers, and write it in the history. */
export async function createRequest(tx: Tx, p: Principal, docType: DocType, d: DocRow, hit: { rule: ApprovalRule; reasons: string[]; about?: Req['about'] }, note: string, def: Def, n: Names, before: string, contentHash: string | null, ip?: string) {
  const id = d.id
  const rid = randomUUID()
  await tx.query(`INSERT INTO approval_request (company_id, id, doc_type, doc_id, doc_no, doc_version, gate, branch_id, party_name, amount, rule, reasons, status, requested_by, note, content_hash, about)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending',$13,$14,$15,$16)`,
    [p.companyId, rid, docType, id, d.docNo, d.version, GATES[docType].gate, d.branchId, d.partyName, d.amount, JSON.stringify(hit.rule), hit.reasons, p.userId, note, contentHash, hit.about ? JSON.stringify(hit.about) : null])
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2', [p.companyId, rid])).rows[0]!
  await audit(tx, p, 'approval_request', entityOf(docType), id, { approval: before }, { approval: 'pending', rule: hit.rule.name, reasons: hit.reasons, waitingFor: firstWho(hit.rule, n, req) }, ip)
  const who = allApprovers(req, n, await delegations(tx, p.companyId))
  await send(tx, p.companyId, def, 'approval.requested', { docType, docId: id, docNo: d.docNo, makerId: p.userId, approverIds: who, branchId: d.branchId, skip: p.userId,
    title: `${docLabel(docType)} ${d.docNo} needs your approval`, body: `${p.name} sent ${d.docNo} (${worth(docType, d.partyName, d.amount)}) for approval: ${hit.reasons.join('; ')}.${note ? ` Note: ${note}` : ''}` }, n)
  return { requestId: rid }
}

/** Approve, reject (with a reason) or send back for revision (with a reason). */
export async function decide(tx: Tx, p: Principal, requestId: string, decision: 'approved' | 'rejected' | 'sent_back', reason: string, ip?: string): Promise<{ status: string; level: number; changed?: string; /** approvals asked at the same time that are still missing */ waitingFor?: string; /** what the document did next by itself */ next?: string }> {
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, requestId])).rows[0]
  if (!req || !sees(p, req)) throw notFound('Approval request')
  const n = await names(tx, p.companyId)
  await escalateDue(tx, p.companyId, [req], n)
  const d = (await docRows(tx, p.companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
  if (req.status !== 'pending') throw conflict(`${req.doc_no} is already ${req.status.replace('_', ' ')}.`)
  if (!d || !isDraft(d.status, req.doc_type) || d.version !== req.doc_version) {
    await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, req.id])
    // answered, not thrown: an error would undo the line above and leave the request waiting for ever
    return { status: 'cancelled', level: stageOf(req.rule, req.current_level).no, changed: `${req.doc_no} was changed after it was sent for approval. It must be sent again.` }
  }
  const dels = await delegations(tx, p.companyId)
  const steps = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2', [p.companyId, req.id])).rows
  const open = openSides(req), able = mine(req, n, dels, steps, p.userId)
  if (!able.length) {
    // why not: not one of them, has decided already, or someone filled the same place first
    if (!open.some(s => approvers(s, n, dels, steps).has(p.userId))) {
      if (open.length < sidesOf(req).length && steps.some(s => s.approver_id === p.userId && stageOf(req.rule, s.level_no).no === stageOf(req.rule, req.current_level).no)) throw conflict('You have already decided this approval.')
      throw forbidden(req.requested_by === p.userId ? 'You cannot approve a document you raised yourself.' : req.about?.userId === p.userId ? 'You cannot approve your own request.' : 'This approval is not waiting for you.')
    }
    if (steps.some(s => open.some(o => o.current_level === s.level_no) && s.approver_id === p.userId)) throw conflict('You have already decided this approval.')
    throw conflict('A colleague in your role has already approved this level.')
  }
  if (decision !== 'approved' && reason.trim().length < 3) throw badRequest(decision === 'rejected' ? 'Say why it is rejected.' : 'Say what should be revised.')
  // an approval counts for everything this person fills now; a refusal is said once, it ends the request
  const given = decision === 'approved' ? able : able.slice(0, 1), me = given[0]!
  for (const g of given) await tx.query(`INSERT INTO approval_step (company_id, request_id, level_no, approver_id, acting_for, decision, reason, escalated) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [p.companyId, req.id, g.side.current_level, p.userId, g.actingFor, decision, reason.trim(), g.slots.includes('escalation')])
  const at = stageOf(req.rule, req.current_level)
  const def = await snapshotDef(tx, p.companyId, GATES[req.doc_type].flow, d.snapshotId)
  const forWhom = me.actingFor ? ` for ${n.users.get(me.actingFor)?.name ?? 'a colleague'}` : ''
  const base = { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: req.requested_by, branchId: req.branch_id, skip: p.userId }
  const told = new Set(allApprovers(req, n, dels, steps))
  const after: Step[] = [...steps, ...given.map(g => ({ request_id: req.id, level_no: g.side.current_level, approver_id: p.userId, acting_for: g.actingFor, decision, reason, at: new Date() }))]
  let status = 'pending', next = req
  if (decision === 'approved') {
    const done = given.filter(({ side, slots, actingFor }) => {
      // "all": every place named on the level is filled; "min": enough different people (an escalation, a reassignment or an Owner standing in decides for the level)
      const level = side.rule.levels[side.current_level - 1]!, prior = steps.filter(s => s.level_no === side.current_level)
      const filled = filledPlaces(side, n, dels, steps)
      slots.forEach(x => filled.add(x))
      const people = new Set([...prior.filter(x => x.decision === 'approved').map(x => x.acting_for ?? x.approver_id), actingFor ?? p.userId])
      const could = [...approvers(side, n, dels, steps).values()].filter(x => !x.actingFor).length
      return forAll(slots) || level.need === 'any' || (level.need === 'min' ? people.size >= Math.max(1, Math.min(level.min ?? 1, could)) : placesOf(level).every(x => filled.has(x)))
    })
    // approvals asked at the same time come together here: the request goes on when the last of them is given
    if (done.length === open.length) {
      const to = at.levels.at(-1)! + 1
      if (to > req.rule.levels.length) status = 'approved'
      else next = { ...req, current_level: to, escalated: false, reassigned_to: null, sides: {}, level_started_at: new Date() }
    } else for (const g of done) await keepSide(tx, p.companyId, req, g.side.current_level, { done: true })
  } else status = decision
  if (status !== 'pending') await tx.query(`UPDATE approval_request SET status=$3, decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, req.id, status])
  else if (next !== req) await tx.query(`UPDATE approval_request SET current_level=$3, level_started_at=now(), escalated=false, reassigned_to=NULL, sides='{}' WHERE company_id=$1 AND id=$2`, [p.companyId, req.id, next.current_level])
  const level = stageOf(req.rule, next.current_level).no
  await audit(tx, p, decision === 'approved' ? 'approve' : decision === 'rejected' ? 'reject' : 'send_back', entityOf(req.doc_type), req.doc_id,
    { approval: 'pending', level: at.no, ...(at.levels.length > 1 ? { approvalOf: together(given.map(g => levelName(req.rule.levels[g.side.current_level - 1]!, n, g.side))) } : {}) },
    { approval: status, level, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(me.actingFor ? { actingFor: n.users.get(me.actingFor)?.name } : {}), rule: req.rule.name }, ip)
  // a request of the staff goes on by itself to the approval its module always asks for (process/follow.ts)
  const goes = status === 'approved' && (STAFF_DOCS.includes(req.doc_type) || req.doc_type === 'material_request' || req.doc_type === 'payroll' || isMaster(req.doc_type)) ? await (await import('./follow.js')).follow(tx, p, req, ip) : null
  if (status === 'approved') await send(tx, p.companyId, def, 'approval.approved', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} is approved`, body: `${p.name}${forWhom} approved ${req.doc_no}. ${goes ?? `You can now ${GATES[req.doc_type].label.toLowerCase()}.`}` }, n)
  else if (status === 'rejected') await send(tx, p.companyId, def, 'approval.rejected', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} was rejected`, body: `${p.name}${forWhom} rejected ${req.doc_no}: ${reason.trim()}` }, n)
  else if (status === 'sent_back') await send(tx, p.companyId, def, 'approval.sent_back', { ...base, title: `${docLabel(req.doc_type)} ${req.doc_no} was sent back`, body: `${p.name}${forWhom} sent ${req.doc_no} back for revision: ${reason.trim()}` }, n)
  else if (next !== req) await send(tx, p.companyId, def, 'approval.requested', { ...base, approverIds: allApprovers(next, n, dels, after),
    title: `${docLabel(req.doc_type)} ${req.doc_no} needs your approval`, body: `${req.doc_no} (${worth(req.doc_type, req.party_name, req.amount)}) passed level ${at.no} and now waits for you: ${req.reasons.join('; ')}.` }, n)
  else if (at.levels.length > 1) {
    // who approved one of them may be out for the others, so it can now wait for someone who was not told before
    const more = allApprovers(req, n, dels, after).filter(id => !told.has(id))
    if (more.length) await send(tx, p.companyId, def, 'approval.requested', { ...base, makerId: null, approverIds: more,
      title: `${docLabel(req.doc_type)} ${req.doc_no} needs your approval`, body: `${req.doc_no} (${worth(req.doc_type, req.party_name, req.amount)}) now waits for you: ${req.reasons.join('; ')}.` }, n)
  }
  return { status, level, ...(status === 'pending' && next === req && at.levels.length > 1 ? { waitingFor: waitsFor(req, n) } : {}), ...(goes ? { next: goes } : {}) }
}

/** Take back a request that is still waiting. Only the person who sent it; the document can then be changed or sent again. */
const bulkOk = (r: Pick<Req, 'rule' | 'doc_type'>) => !!r.rule.bulk && BULK_DOCS.includes(r.doc_type)

/** One of many approvals given at once: only where the rule the document was sent under allows it. Decided like any other. */
export async function approveOneOfMany(tx: Tx, p: Principal, requestId: string, ip?: string): Promise<{ docNo: string; status: string; waitingFor?: string; changed?: string; next?: string }> {
  const r = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, requestId])).rows[0]
  if (!r || !sees(p, r)) throw notFound('Approval request')
  if (!bulkOk(r)) throw conflict(`${r.doc_no} is approved on its own, not together with others.`)
  return { docNo: r.doc_no, ...await decide(tx, p, requestId, 'approved', '', ip) }
}

export async function withdraw(tx: Tx, p: Principal, requestId: string, ip?: string) {
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, requestId])).rows[0]
  if (!req || !sees(p, req)) throw notFound('Approval request')
  if (req.requested_by !== p.userId) throw forbidden('Only the person who sent it for approval can take it back.')
  if (req.status !== 'pending') throw conflict(`${req.doc_no} is already ${req.status.replace('_', ' ')}.`)
  await tx.query(`UPDATE approval_request SET status='withdrawn', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, req.id])
  await audit(tx, p, 'approval_withdraw', entityOf(req.doc_type), req.doc_id, { approval: 'pending', level: stageOf(req.rule, req.current_level).no }, { approval: 'withdrawn' }, ip)
  return { status: 'withdrawn' }
}

/** Move the level a request waits at to one person (an approver is away or has left). An administrator does this, with a reason. */
export async function reassign(tx: Tx, p: Principal, requestId: string, userId: string, reason: string, ip?: string, level?: number) {
  const req = (await tx.query<Req>('SELECT * FROM approval_request WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, requestId])).rows[0]
  if (!req || !sees(p, req)) throw notFound('Approval request')
  if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can move an approval to someone else.')
  if (req.status !== 'pending') throw conflict(`${req.doc_no} is already ${req.status.replace('_', ' ')}.`)
  const n = await names(tx, p.companyId), to = n.users.get(userId)
  if (!to?.active) throw badRequest('Choose someone who can sign in.')
  if (userId === req.requested_by) throw badRequest(`${to.name} sent this document, so they cannot approve it.`)
  if (userId === req.about?.userId) throw badRequest(`${to.name} asked for this, so they cannot approve it.`)
  if (!isMaster(req.doc_type) && !to.allBranches && !to.branches.includes(req.branch_id)) throw badRequest(`${to.name} cannot see documents of ${n.branches.get(req.branch_id) ?? 'this branch'}.`)
  const steps = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2', [p.companyId, req.id])).rows
  const open = openSides(req)
  if (level === undefined && open.length > 1) throw badRequest('It waits for more than one approval now. Choose which one to move.')
  const side = level === undefined ? open[0]! : open.find(s => s.current_level === level)
  if (!side) throw conflict('That approval is no longer waiting. Open the document again.')
  if (steps.some(s => s.level_no === side.current_level && s.approver_id === userId) || (req.rule.separate && earlier(side, steps).has(userId))) throw badRequest(`${to.name} has already approved this document.`)
  const was = levelName(req.rule.levels[side.current_level - 1]!, n, side)
  if (side === req) await tx.query('UPDATE approval_request SET reassigned_to=$3, level_started_at=now(), escalated=false WHERE company_id=$1 AND id=$2', [p.companyId, req.id, userId])
  else await keepSide(tx, p.companyId, req, side.current_level, { reassigned: userId, escalated: false, since: new Date().toISOString() })
  await audit(tx, p, 'approval_reassign', entityOf(req.doc_type), req.doc_id, { waitingFor: was, level: stageOf(req.rule, req.current_level).no }, { waitingFor: to.name, reason }, ip)
  const d = (await docRows(tx, p.companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
  const def = await snapshotDef(tx, p.companyId, GATES[req.doc_type].flow, d?.snapshotId ?? null)
  const who = [...approvers({ ...side, reassigned_to: userId, escalated: false }, n, await delegations(tx, p.companyId), steps).keys()]
  await send(tx, p.companyId, def, 'approval.requested', { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: null, branchId: req.branch_id, approverIds: who, skip: p.userId,
    title: `${docLabel(req.doc_type)} ${req.doc_no} needs your approval`, body: `${p.name} moved this approval to ${to.name}: ${reason}. ${req.doc_no} (${worth(req.doc_type, req.party_name, req.amount)}): ${req.reasons.join('; ')}.` }, n)
  return { waitingFor: to.name }
}

/** Escalate requests not decided within the hours their level allows: the escalation role or user may now decide too. Returns those escalated now. */
async function escalateDue(tx: Tx, companyId: string, reqs: Req[], n: Names) {
  const now = new Set<string>()
  for (const req of reqs) for (const side of req.status === 'pending' ? openSides(req) : []) {
    if (side.escalated) continue
    const level = req.rule.levels[side.current_level - 1]
    if (!level?.escalateAfterHours || workedMs(calendarFor(n.calendars, req.branch_id), side.level_started_at, new Date()) < level.escalateAfterHours * 3600_000) continue
    if (side === req) {
      const r = await tx.query(`UPDATE approval_request SET escalated=true WHERE company_id=$1 AND id=$2 AND status='pending' AND NOT escalated`, [companyId, req.id])
      if (!r.rowCount) continue
    } else await keepSide(tx, companyId, req, side.current_level, { escalated: true })
    side.escalated = true
    now.add(`${req.id}:${side.current_level}`)
    await audit(tx, { companyId, userId: null }, 'escalate', entityOf(req.doc_type), req.doc_id, { approval: 'pending', level: stageOf(req.rule, req.current_level).no }, { approval: 'pending', escalated: true, afterHours: level.escalateAfterHours, to: level.escalateToRole ? n.roles.get(level.escalateToRole)?.name : n.users.get(level.escalateToUser ?? '')?.name })
    const d = (await docRows(tx, companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
    const def = await snapshotDef(tx, companyId, GATES[req.doc_type].flow, d?.snapshotId ?? null)
    const steps = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2', [companyId, req.id])).rows
    const all = approvers(side, n, await delegations(tx, companyId), steps)
    await send(tx, companyId, def, 'approval.escalated', { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: req.requested_by, branchId: req.branch_id,
      approverIds: [...all].filter(([, v]) => v.slots.includes('escalation')).map(([id]) => id),
      title: `${docLabel(req.doc_type)} ${req.doc_no} has waited ${level.escalateAfterHours} ${calendarFor(n.calendars, req.branch_id) ? 'working ' : ''}hours for approval`, body: `${req.doc_no} (${worth(req.doc_type, req.party_name, req.amount)}) was not decided in time and is escalated to you: ${req.reasons.join('; ')}.` }, n)
  }
  return now
}

/** No more reminders than this for one approval, so a forgotten document does not fill everyone's bell. */
const MOST_REMINDERS = 10
/**
 * Remind those who must approve, at the hours their level sets. One at a time: when the server was away for several, only
 * one is sent. An approval that has just become late is not reminded as well: the escalation tells its people.
 */
async function remindDue(tx: Tx, companyId: string, reqs: Req[], n: Names, justLate: Set<string>) {
  let dels: Delegation[] | null = null
  for (const req of reqs) for (const side of req.status === 'pending' ? openSides(req) : []) {
    const level = req.rule.levels[side.current_level - 1]
    if (!level?.remindAfterHours) continue
    const cal = calendarFor(n.calendars, req.branch_id), hours = workedMs(cal, side.level_started_at, new Date()) / 3600_000
    if (hours < level.remindAfterHours) continue
    const due = Math.min(MOST_REMINDERS, 1 + (level.remindEveryHours ? Math.floor((hours - level.remindAfterHours) / level.remindEveryHours + 1e-9) : 0))
    const since = side.level_started_at.toISOString(), had = req.reminders?.[side.current_level]
    if (had?.since === since && had.n >= due) continue
    req.reminders = { ...(req.reminders ?? {}), [side.current_level]: { n: due, since } }
    await tx.query('UPDATE approval_request SET reminders=$3 WHERE company_id=$1 AND id=$2', [companyId, req.id, JSON.stringify(req.reminders)])
    if (justLate.has(`${req.id}:${side.current_level}`)) continue
    // a document changed after it was sent must be sent again: nobody is reminded of it
    const d = (await docRows(tx, companyId, req.doc_type, [req.doc_id])).get(req.doc_id)
    if (!d || !isDraft(d.status, req.doc_type) || d.version !== req.doc_version) continue
    const def = await snapshotDef(tx, companyId, GATES[req.doc_type].flow, d.snapshotId ?? null)
    const steps = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2', [companyId, req.id])).rows
    dels ??= await delegations(tx, companyId)
    const all = approvers(side, n, dels, steps), done = new Set(steps.filter(s => s.level_no === side.current_level).map(s => s.approver_id))
    const left = [...all].filter(([id, v]) => !done.has(id) && stillOpen(side, n, dels!, v.slots, steps)).map(([id]) => id), late = lateAt(side, n)
    await send(tx, companyId, def, 'approval.reminder', { docType: req.doc_type, docId: req.doc_id, docNo: req.doc_no, makerId: req.requested_by, branchId: req.branch_id, approverIds: left,
      title: `Reminder: ${docLabel(req.doc_type)} ${req.doc_no} still needs approval`,
      body: `${req.doc_no} (${worth(req.doc_type, req.party_name, req.amount)}) has waited for ${levelName(level, n, side)} since ${dubai(side.level_started_at)}: ${req.reasons.join('; ')}.${late ? ` If nobody decides by ${dubai(late)}, it goes to ${level.escalateToRole ? n.roles.get(level.escalateToRole)?.name : n.users.get(level.escalateToUser ?? '')?.name} too.` : ''}` }, n)
  }
}

/** Run the escalation and reminder check for a company (the server's timer, and whenever approvals are listed). */
export async function sweep(tx: Tx, companyId: string) {
  const reqs = (await tx.query<Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND status='pending' AND (NOT escalated OR jsonb_path_exists(rule, '$.levels[*].remindAfterHours')) FOR UPDATE SKIP LOCKED`, [companyId])).rows
  if (!reqs.some(r => openSides(r).some(s => { const l = r.rule.levels[s.current_level - 1]; return l?.escalateAfterHours || l?.remindAfterHours }))) return
  const n = await names(tx, companyId)
  await remindDue(tx, companyId, reqs, n, await escalateDue(tx, companyId, reqs, n))
}

/** A pending request stops counting the moment its document is changed, cancelled or moved on some other way. */
export async function cancelPending(tx: Tx, p: Principal, docType: DocType, id: string, why: string, ip?: string) {
  const ctx = await loadCtx(tx, p.companyId)
  if (ctx.plain) return
  const r = await tx.query<{ id: string }>(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3 AND status='pending' RETURNING id`, [p.companyId, docType, id])
  if (r.rowCount) await audit(tx, p, 'approval_cancel', entityOf(docType), id, { approval: 'pending' }, { approval: 'cancelled', why }, ip)
}

/** The approvals list: waiting for me, sent by me, decided by me (My Tasks), and (for those who see the setup) everything, newest first. */
export async function inbox(tx: Tx, p: Principal, scope: 'mine' | 'sent' | 'all' | 'done') {
  await sweep(tx, p.companyId)
  const reqs = (await tx.query<Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND status NOT IN ('cancelled','withdrawn') AND ($2 <> 'mine' OR status='pending') AND ($2 <> 'sent' OR requested_by=$3)
    AND ($2 <> 'done' OR EXISTS (SELECT 1 FROM approval_step s WHERE s.company_id=approval_request.company_id AND s.request_id=approval_request.id AND s.approver_id=$3)) ORDER BY (status='pending') DESC, requested_at DESC LIMIT 300`, [p.companyId, scope, p.userId])).rows
  if (!reqs.length) return []
  const n = await names(tx, p.companyId), dels = await delegations(tx, p.companyId)
  const steps = (await tx.query<Step>(`SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2) ORDER BY at`, [p.companyId, reqs.map(r => r.id)])).rows
  const out = []
  for (const r of reqs) {
    const able = mine(r, n, dels, steps, p.userId), canDecide = able.length > 0
    const at = stageOf(r.rule, r.current_level), v = view(r, n, steps, canDecide), acting = able[0]?.actingFor
    if (scope === 'mine' && !canDecide) continue
    if (scope === 'all' && !sees(p, r)) continue
    if (scope !== 'mine' && scope !== 'done' && r.requested_by !== p.userId && !canDecide && !can(p, 'settings', 'view') && !can(p, 'finance', 'view')) continue
    out.push({
      id: r.id, docType: r.doc_type, docId: r.doc_id, docNo: r.doc_no, doc: docLabel(r.doc_type), party: r.party_name, amount: NO_AMOUNT.includes(r.doc_type) || (r.doc_type === 'payroll' ? !can(p, 'hr', 'view') && !canDecide && scope !== 'done' : VALUE_HIDDEN.includes(r.doc_type) && !seesStockCost(p)) ? null : r.amount, branchId: r.branch_id, branchName: n.branches.get(r.branch_id) ?? (WHOLE_COMPANY.includes(r.doc_type) ? 'All branches' : ''),
      rule: r.rule.name, reasons: r.reasons, status: r.status, level: at.no, levels: at.of, note: r.note, escalated: r.status === 'pending' ? !!v.escalated : r.escalated, sides: v.sides ?? null,
      requestedBy: n.users.get(r.requested_by)?.name ?? '', requestedAt: r.requested_at.toISOString(), decidedAt: r.decided_at?.toISOString() ?? null,
      waitingFor: v.waitingFor ?? null, dueAt: v.dueAt ?? null, actingFor: acting ? n.users.get(acting)?.name ?? null : null,
      message: v.message,
      steps: steps.filter(s => s.request_id === r.id).map(s => ({ level: stageOf(r.rule, s.level_no).no, side: stageOf(r.rule, s.level_no).levels.length > 1 ? levelName(r.rule.levels[s.level_no - 1]!, n, { branch_id: r.branch_id, requested_by: r.requested_by, about: r.about }) : null, by: n.users.get(s.approver_id)?.name ?? '', actingFor: s.acting_for ? n.users.get(s.acting_for)?.name ?? null : null, decision: s.decision, reason: s.reason, at: s.at.toISOString() })),
      /** may be approved together with others */ bulk: canDecide && bulkOk(r),
      reassigned: sidesOf(r).some(s => !!s.reassigned_to),
      actions: [...(canDecide ? ['approve', 'reject', 'send_back'] : []), ...(r.status === 'pending' && r.requested_by === p.userId ? ['withdraw'] : []), ...(r.status === 'pending' && can(p, 'settings', 'create') && sees(p, r) ? ['reassign'] : [])],
    })
  }
  return out
}

export { DOC_TYPES }
