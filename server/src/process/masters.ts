import { randomUUID } from 'node:crypto'
import { toPlain } from '../../../src/lib/richText.js'
import { savepoint, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, conflict, forbidden, isScreenBased, notFound, screenOfPath, seesStockCost, type Principal } from '../access.js'
import { LEDGER_RULES, type LedgerKind } from '../itemLedgerKinds.js'
import { GATES, canonical, type ApprovalRule, type Def, type MasterKind } from './model.js'
import * as proc from './engine.js'
import type { DocRow, Req } from './engine.js'
import { diffOf, fieldsChanged, type MasterDiff, type MasterRow } from './masterFacts.js'

/* Workflow Studio 3C (23 Dec): new and changed customers, suppliers and items under the approval rules.

   - A new record is saved as always, so the document it was made for keeps it, and is marked "unapproved": no document can go on
     with it (process/hold.ts) until its approval is given.
   - A change is tried in full, with every check of the form, and undone where a rule asks for approval. What was entered is kept
     here and saved again, as the same person, once approved. Until then the values in use stay as they are.
   - What was read from the database before and after decides, never the caller, so every way to change a record meets the rule.
   A company with no rule for them returns before any of it. */

export interface Change { id: string; kind: MasterKind; action: 'new' | 'change'; record_id: string; doc_no: string; name: string; status: 'draft' | 'applied' | 'dropped'; version: number
  payload: Record<string, unknown> | null; before: MasterRow | null; after: MasterRow; fields: string[]; what: string[]; last_error: string | null; created_by: string; created_at: Date }
/** What the save of a record answers with when its approval is waited for. */
export interface Waiting { action: 'new' | 'change'; message: string }

const GATE = (k: MasterKind) => GATES[k].gate
export const PATH: Record<MasterKind, string> = { customer: '/api/customers', supplier: '/api/suppliers', item: '/api/items' }
/** Someone whose role is set screen by screen, as they stand on this record's own screen. */
const onForm = (p: Principal, kind: MasterKind): Principal => isScreenBased(p.perms) ? { ...p, screen: screenOfPath('PUT', PATH[kind]) } : p
/** May this person add and change records of this kind? The same rights their forms ask for. */
const mayMake = (who: Principal, kind: MasterKind, p = onForm(who, kind)) => kind === 'item' ? can(p, 'inventory', 'create') : can(p, 'crm', 'create') || can(p, kind === 'customer' ? 'sales' : 'procurement', 'create')
const maySee = (who: Principal, kind: MasterKind, p = onForm(who, kind)) => kind === 'item' ? can(p, 'inventory', 'view') : can(p, 'crm', 'view') || can(p, kind === 'customer' ? 'sales' : 'procurement', 'view') || can(p, 'finance', 'view')

const read = async (tx: Tx, companyId: string, kind: MasterKind, key: string): Promise<MasterRow | null> => (await import('../routes/masters.js')).readMaster(tx, companyId, kind, key)
const codeOf = (kind: MasterKind, row: MasterRow) => String(kind === 'item' ? row.sku : row.code)
const isUnapproved = async (tx: Tx, companyId: string, kind: MasterKind, key: string) =>
  !!(await tx.query<{ u: boolean }>(kind === 'item' ? 'SELECT unapproved AS u FROM item WHERE company_id=$1 AND sku=$2' : 'SELECT unapproved AS u FROM party WHERE company_id=$1 AND id=$2', [companyId, key])).rows[0]?.u

/** The setup in force where it has a rule for these records; null when nothing of this applies. */
async function ruled(tx: Tx, p: Principal, kinds: MasterKind[]): Promise<Def | null> {
  const def = await proc.currentDef(tx, p, 'masters', null)
  return def?.approvals.some(r => r.active && kinds.some(k => r.gate === GATE(k))) ? def : null
}
const openChange = async (tx: Tx, companyId: string, kind: MasterKind, key: string) =>
  (await tx.query<Change>(`SELECT * FROM master_change WHERE company_id=$1 AND kind=$2 AND record_id=$3 AND status='draft' FOR UPDATE`, [companyId, kind, key])).rows[0] ?? null
const requestOf = async (tx: Tx, companyId: string, c: Change): Promise<Req | null> => {
  const r = (await proc.latestRequests(tx, companyId, c.kind, [c.id])).get(c.id)
  return r && r.doc_version === c.version ? r : null
}

type Hit = { rule: ApprovalRule; reasons: string[] }
/** The rule that holds for this record as it was and as it is to be. */
async function hitOf(tx: Tx, p: Principal, kind: MasterKind, m: MasterDiff, def: Def, n: proc.Names): Promise<Hit | null> {
  const d: DocRow = { id: '', docNo: '', status: 'draft', version: 1, branchId: '', amount: '0', partyId: null, partyName: '', createdBy: p.userId, snapshotId: null, master: m }
  return proc.ruleFor(tx, p.companyId, kind, d, def, n, p.userId)
}
async function keep(tx: Tx, p: Principal, kind: MasterKind, key: string, m: MasterDiff, payload: unknown, name: string): Promise<string> {
  const id = randomUUID()
  await tx.query(`INSERT INTO master_change (company_id, id, kind, action, record_id, doc_no, name, payload, before, after, fields, what, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [p.companyId, id, kind, m.action, key, codeOf(kind, m.after), name.slice(0, 200), payload === null ? null : JSON.stringify(payload), m.before ? JSON.stringify(m.before) : null, JSON.stringify(m.after), m.fields, m.what, p.userId])
  return id
}
/** Send what waits to its approvers. */
async function ask(tx: Tx, p: Principal, kind: MasterKind, id: string, hit: Hit, def: Def, n: proc.Names, note: string, before: string, ip?: string): Promise<string> {
  await proc.pin(tx, p, kind, id, '')
  const d = (await proc.docRows(tx, p.companyId, kind, [id])).get(id)!
  await proc.createRequest(tx, p, kind, d, hit, note, def, n, before, null, ip)
  return proc.firstWho(hit.rule, n, { branch_id: '', requested_by: p.userId })
}
const close = (tx: Tx, companyId: string, id: string, status: 'applied' | 'dropped') => tx.query('UPDATE master_change SET status=$3, closed_at=now(), last_error=NULL WHERE company_id=$1 AND id=$2', [companyId, id, status])
const stop = (tx: Tx, companyId: string, c: Change) => tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3 AND status='pending'`, [companyId, c.kind, c.id])
/** Let documents use it. A family of variants is one approval: its variants go with it. */
async function release(tx: Tx, companyId: string, kind: MasterKind, key: string) {
  if (kind === 'item') await tx.query('UPDATE item SET unapproved=false, version=version+1 WHERE company_id=$1 AND (sku=$2 OR variant_of=$2) AND unapproved', [companyId, key])
  else await tx.query('UPDATE party SET unapproved=false, version=version+1 WHERE company_id=$1 AND id=$2 AND unapproved', [companyId, key])
}

const waitWords = (who: string) => `It is saved and waits for ${who} approval. You can choose it on a document now; the document can be submitted once it is approved.`

/**
 * A record that was just added. Called in the same transaction by everything that adds one for a person. `variants`: the items of a
 * family made with it, or added to it now.
 */
export async function newMaster(tx: Tx, p: Principal, kind: MasterKind, key: string, o: { variants?: string[]; ip?: string } = {}): Promise<Waiting | null> {
  const def = await ruled(tx, p, [kind]), was = await openChange(tx, p.companyId, kind, key)
  if (!def && !was) return null
  const after = (await read(tx, p.companyId, kind, key))!, m = diffOf(kind, null, after), n = await proc.names(tx, p.companyId)
  const hit = def ? await hitOf(tx, p, kind, m, def, n) : null
  if (!def || !hit) return null
  if (was?.action === 'change' && (await requestOf(tx, p.companyId, was))?.status === 'pending') throw conflict(`A change to ${was.name} waits for approval. Take it back first, or wait until it is decided.`)
  if (was) { await stop(tx, p.companyId, was); await close(tx, p.companyId, was.id, 'dropped') }
  if (o.variants?.length) await tx.query('UPDATE item SET unapproved=true WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, o.variants])
  else await tx.query(kind === 'item' ? 'UPDATE item SET unapproved=true WHERE company_id=$1 AND sku=$2' : 'UPDATE party SET unapproved=true WHERE company_id=$1 AND id=$2', [p.companyId, key])
  const id = await keep(tx, p, kind, key, m, null, `${String(after.name)}${o.variants?.length ? ` (${o.variants.length} variant${o.variants.length === 1 ? '' : 's'})` : ''}`)
  return { action: 'new', message: waitWords(await ask(tx, p, kind, id, hit, def, n, '', 'none', o.ip)) }
}

/** Undoes the change that was tried, and carries out what is to be asked. */
class Hold extends Error { constructor(readonly m: MasterDiff, readonly hit: Hit) { super('held') } }

/**
 * A change to a record. `work` makes the change, with every check of its form; it is kept, or undone and sent for approval. Without a
 * `payload` (a change made from another screen, which cannot be kept) it is refused, naming the place to make it.
 */
export async function changeMaster<T>(tx: Tx, p: Principal, kind: MasterKind, key: string, o: { payload?: unknown; ip?: string }, work: () => Promise<T>): Promise<{ done: T; waiting?: Waiting } | { done: null; waiting: Waiting }> {
  if ((await proc.loadCtx(tx, p.companyId)).plain) return { done: await work() }
  if (await isUnapproved(tx, p.companyId, kind, key)) return again(tx, p, kind, key, o.ip, work)
  const before = await read(tx, p.companyId, kind, key)
  // the same company on the other side takes the name, TRN and address of this one, so its rules are asked too
  const twin = kind === 'item' ? null : before?.counterpartId as string | null | undefined, other: MasterKind = kind === 'customer' ? 'supplier' : 'customer'
  const def = await ruled(tx, p, twin ? [kind, other] : [kind])
  const open = before ? await openChange(tx, p.companyId, kind, key) : null
  if (!def && !open) return { done: await work() }
  if (!before) return { done: await work() }
  const pending = open && (await requestOf(tx, p.companyId, open))?.status === 'pending'
  if (pending) {
    const v = proc.view((await requestOf(tx, p.companyId, open))!, await proc.names(tx, p.companyId), [], false)
    throw conflict(`A change to ${open.name} waits for ${v.waitingFor} approval. It can be changed again once that is decided or taken back.`)
  }
  const twinBefore = twin ? await read(tx, p.companyId, other, twin) : null, n = await proc.names(tx, p.companyId)
  try {
    const done = await savepoint(tx, async () => {
      const r = await work()
      if (!def) return r
      const m = diffOf(kind, before, (await read(tx, p.companyId, kind, key))!)
      const hit = m.fields.length ? await hitOf(tx, p, kind, m, def, n) : null
      const t = !hit && twinBefore ? diffOf(other, twinBefore, (await read(tx, p.companyId, other, twin!))!) : null
      const also = hit ?? (t?.fields.length ? await hitOf(tx, p, other, t, def, n) : null)
      if (also) throw new Hold(m, also)
      return r
    })
    // saved without asking: what was refused or sent back before is over
    if (open) await close(tx, p.companyId, open.id, 'dropped')
    return { done }
  } catch (e) {
    if (!(e instanceof Hold)) throw e
    if (o.payload === undefined) throw conflict(`This change to ${String(before.name)} needs approval (${e.hit.reasons.join('; ')}). Make it on the ${kind === 'item' ? 'item' : kind} itself, so it is sent for approval.`)
    if (open) await close(tx, p.companyId, open.id, 'dropped')
    const id = await keep(tx, p, kind, key, e.m, o.payload, String(before.name))
    const who = await ask(tx, p, kind, id, e.hit, def!, n, '', 'none', o.ip)
    return { done: null, waiting: { action: 'change', message: `The change waits for ${who} approval. Until then the values in use stay as they are.` } }
  }
}

/** One change to several records at once (the members of a customer group). Refused as a whole where one of them needs approval. */
export async function changeMany<T>(tx: Tx, p: Principal, kind: MasterKind, keys: string[], work: () => Promise<T>): Promise<T> {
  const def = keys.length ? await ruled(tx, p, [kind]) : null
  if (!def) return work()
  const was = new Map<string, MasterRow>(), n = await proc.names(tx, p.companyId)
  for (const k of keys) { const r = await read(tx, p.companyId, kind, k); if (r && !r.unapproved) was.set(k, r) }
  const done = await work()
  for (const [k, before] of was) {
    const m = diffOf(kind, before, (await read(tx, p.companyId, kind, k))!), hit = m.fields.length ? await hitOf(tx, p, kind, m, def, n) : null
    if (hit) throw conflict(`This change to ${String(before.name)} needs approval (${hit.reasons.join('; ')}). Make it on the ${kind} itself, so it is sent for approval.`)
  }
  return done
}

/** A new record that is not approved yet is changed: nothing uses it, so it is changed at once and sent again. */
async function again<T>(tx: Tx, p: Principal, kind: MasterKind, key: string, ip: string | undefined, work: () => Promise<T>): Promise<{ done: T; waiting?: Waiting }> {
  const was = await read(tx, p.companyId, kind, key), done = await work(), after = (await read(tx, p.companyId, kind, key))!
  // a variant is approved with its family
  const c = await openChange(tx, p.companyId, kind, kind === 'item' && after.variantOf ? String(after.variantOf) : key)
  if (!c || (was && !fieldsChanged(was, after).length)) return { done }
  const own = c.record_id === key ? after : c.after, m = diffOf(kind, null, own)
  const before = (await requestOf(tx, p.companyId, c))?.status ?? 'none'
  await stop(tx, p.companyId, c)
  await tx.query('UPDATE master_change SET version=version+1, after=$3, name=CASE WHEN record_id=$4 THEN $5 ELSE name END, process_snapshot_id=NULL, last_error=NULL WHERE company_id=$1 AND id=$2', [p.companyId, c.id, JSON.stringify(own), key, String(after.name)])
  const n = await proc.names(tx, p.companyId), def = await ruled(tx, p, [kind]), hit = def ? await hitOf(tx, p, kind, m, def, n) : null
  if (!def || !hit) { await release(tx, p.companyId, kind, c.record_id); await close(tx, p.companyId, c.id, 'applied'); return { done } }
  return { done, waiting: { action: 'new', message: waitWords(await ask(tx, p, kind, c.id, hit, def, n, '', before, ip)) } }
}

/** What was entered, saved again now. A field somebody else changed meanwhile, which this change did not touch, keeps their value. */
function merged(c: Change, now: MasterRow): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(c.payload ?? {}), version: now.version }
  for (const k of Object.keys(out)) if (k !== 'version' && k in now && c.before && !c.fields.includes(k) && canonical(now[k]) !== canonical(c.before[k])) out[k] = now[k]
  return out
}

/** Put an approved record or change to use, as `maker`. Refused with the reason of the form where it no longer fits. */
export async function apply(tx: Tx, maker: Principal, c: Change, ip?: string) {
  if (c.action === 'new') await release(tx, maker.companyId, c.kind, c.record_id)
  else {
    const now = await read(tx, maker.companyId, c.kind, c.record_id)
    if (!now) throw notFound(GATES[c.kind].doc)
    if (!mayMake(maker, c.kind)) throw forbidden(`${maker.name} can no longer change ${c.kind}s`)
    await savepoint(tx, async () => (await import('../routes/masters.js')).writeMaster(tx, onForm(maker, c.kind), c.kind, c.record_id, merged(c, now), ip))
  }
  await close(tx, maker.companyId, c.id, 'applied')
}
export const loadChange = async (tx: Tx, companyId: string, id: string) => (await tx.query<Change>('SELECT * FROM master_change WHERE company_id=$1 AND id=$2 FOR UPDATE', [companyId, id])).rows[0] ?? null

/* ---- for the screens ------------------------------------------------------------------------------------- */
const LABELS: Record<string, string> = {
  name: 'Name', code: 'Code', sku: 'Item code', creditLimit: 'Credit limit', creditDays: 'Payment days', freezeDays: 'Freeze after (days past due)', paymentTermsId: 'Payment terms', bankName: 'Bank', bankAccountName: 'Bank account name', bankAccountNo: 'Bank account number', iban: 'IBAN', swift: 'SWIFT',
  priceListId: 'Price list', defaultDiscount: 'Default discount', customerGroupId: 'Customer group', trn: 'TRN', vatTreatment: 'VAT treatment', vatStatus: 'VAT status', partyType: 'Type', currency: 'Currency', allowedCurrencies: 'Allowed currencies', active: 'Active', salesmanId: 'Salesman',
  contact: 'Contact', phone: 'Phone', email: 'Email', address: 'Address', address2: 'Address line 2', city: 'City', state: 'State', country: 'Country', poBox: 'PO box', postalCode: 'Postal code', stage: 'Stage', costCentre: 'Cost centre', ledgers: 'Ledger accounts', attrs: 'Your own fields',
  salePrice: 'Selling price', minPrice: 'Lowest price', stdCost: 'Standard cost', units: 'Packs', uom: 'Stock unit', kind: 'What it is', taxCode: 'Tax code', category: 'Category', group: 'Group', barcode: 'Barcode', moreBarcodes: 'More barcodes', reorderLevel: 'Reorder level', brand: 'Brand', description: 'Description',
  hsCode: 'HS code', oldCode: 'Old code', catId: 'Category in the tree', spec: 'Details', attributes: 'Details', hasExpiry: 'Has an expiry date', batchTracked: 'Tracked by batch', serialTracked: 'Tracked by serial number', ctNo: 'Corporate tax number', dln: 'Licence number', din: 'DIN', idNo: 'ID number', tin: 'TIN',
}
const label = (k: string) => LABELS[k] ?? k.replace(/Id$/, '').replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, c => c.toUpperCase())
const MONEY = new Set(['creditLimit', 'salePrice', 'minPrice', 'stdCost'])
const BANK = new Set(['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'])
const WORDS: Record<string, string> = { standard: 'Standard', zero: 'Zero rated', overseas: 'Overseas', stock: 'Stock item', service: 'Service', nonstock: 'Non-stock item', company: 'Company', individual: 'Individual' }
/** The fields worth showing of a new record, in this order; the others only when they are filled. */
const FIRST: Record<MasterKind, string[]> = {
  customer: ['name', 'trn', 'contact', 'phone', 'email', 'city', 'creditLimit', 'creditDays', 'freezeDays', 'paymentTermsId', 'allowedCurrencies', 'priceListId', 'defaultDiscount', 'customerGroupId', 'salesmanId', 'bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'],
  supplier: ['name', 'trn', 'contact', 'phone', 'email', 'city', 'creditDays', 'paymentTermsId', 'currency', 'allowedCurrencies', 'bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'],
  item: ['name', 'kind', 'uom', 'category', 'brand', 'salePrice', 'minPrice', 'stdCost', 'taxCode', 'units'],
}
export interface ChangeLine { label: string; from: string; to: string }
/** What is new or changed, in words. `all`: whoever decides sees the bank details they are asked about. */
export async function changeLines(tx: Tx, p: Principal, c: Pick<Change, 'kind' | 'action' | 'before' | 'after' | 'fields'>, all: boolean): Promise<ChangeLine[]> {
  const names = new Map<string, string>()
  const ids = (k: string) => [c.before?.[k], c.after[k]].filter((x): x is string => typeof x === 'string' && !!x)
  for (const [k, table] of [['paymentTermsId', 'payment_terms'], ['priceListId', 'price_list'], ['customerGroupId', 'customer_group'], ['salesmanId', 'app_user'], ['agencyId', 'list_value']] as const) if (k !== 'agencyId' && ids(k).length)
    for (const r of (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM ${table} WHERE company_id=$1 AND id = ANY($2)`, [p.companyId, ids(k)])).rows) names.set(r.id, r.name)
  const say = (k: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return ''
    if (k === 'stdCost' && !seesStockCost(p)) return 'Hidden'
    if (BANK.has(k) && !all && !can(p, 'finance', 'view')) return 'Hidden'
    if (k === 'creditLimit' && !Number(v)) return 'No limit'
    if (MONEY.has(k)) return `AED ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
    if (k === 'defaultDiscount') return `${Number(v)}%`
    if (k === 'freezeDays') return Number(v) ? `${Number(v)} days` : 'Never'
    if (k === 'creditDays') return `${Number(v)} days`
    if (typeof v === 'boolean') return v ? 'Yes' : 'No'
    if (k === 'description') return toPlain(String(v))
    if (k === 'allowedCurrencies') return (v as string[]).join(', ') || (c.action === 'change' ? 'Billing currency only' : '')
    if (k === 'ledgers') return Object.entries(v as Record<string, string>).map(([a, x]) => `${LEDGER_RULES[a as LedgerKind]?.label ?? a}: ${x}`).join(', ') || 'Usual accounts'
    if (k === 'moreBarcodes') return (v as { uom: string; barcode: string }[]).map(b => `${b.uom} ${b.barcode}`).join(', ') || 'None'
    if (k === 'units') return (v as { uom: string; factor: string; price: string | null }[]).map(u => `${u.uom} of ${Number(u.factor)}${u.price != null ? ` at AED ${Number(u.price).toFixed(2)}` : ''}`).join(', ')
    if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== '' && x !== null).map(([a, x]) => `${a.replace(/^u_/, '')}: ${typeof x === 'object' ? JSON.stringify(x) : String(x)}`).join(', ')
    return names.get(String(v)) ?? WORDS[String(v)] ?? String(v)
  }
  const keys = c.action === 'change' ? c.fields : FIRST[c.kind].filter(k => k in c.after && (k === 'creditLimit' || say(k, c.after[k]) !== '') && !(k === 'defaultDiscount' && !Number(c.after[k])) && !(k === 'minPrice' && !Number(c.after[k])))
  return keys.map(k => ({ label: label(k), from: c.before ? say(k, c.before[k]) : '', to: say(k, c.after[k]) }))
}

export interface ChangeView { id: string; kind: MasterKind; action: 'new' | 'change'; docNo: string; name: string; recordId: string; status: 'pending' | 'approved' | 'rejected' | 'sent_back' | 'not_sent'; message: string; lines: ChangeLine[]; by: string; requestId: string | null
  actions: ('approve' | 'reject' | 'send_back' | 'withdraw' | 'send' | 'drop' | 'use')[]; /** what was entered, to go on from it */ proposed?: MasterRow }
/** What waits on a record, for its own panel. Null when nothing does. */
export async function changeOn(tx: Tx, p: Principal, kind: MasterKind, key: string): Promise<ChangeView | null> {
  const top = kind === 'item' ? (await tx.query<{ f: string | null }>('SELECT CASE WHEN unapproved THEN variant_of END AS f FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, key])).rows[0]?.f ?? key : key
  const c = (await tx.query<Change>(`SELECT * FROM master_change WHERE company_id=$1 AND kind=$2 AND record_id=$3 AND status='draft'`, [p.companyId, kind, top])).rows[0]
  return c ? changeView(tx, p, c) : null
}
export async function changeView(tx: Tx, p: Principal, c: Change): Promise<ChangeView> {
  const req = await requestOf(tx, p.companyId, c), n = await proc.names(tx, p.companyId)
  const steps = req ? (await tx.query<proc.Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id=$2 ORDER BY at', [p.companyId, req.id])).rows : []
  const decides = !!req && proc.mine(req, n, await proc.delegations(tx, p.companyId), steps, p.userId).length > 0, took = decides || steps.some(s => s.approver_id === p.userId)
  if (!maySee(p, c.kind) && !took && c.created_by !== p.userId) throw forbidden(`Your role cannot view ${c.kind}s.`)
  const v = req && req.status !== 'cancelled' && req.status !== 'withdrawn' ? proc.view(req, n, steps, decides) : null
  const status = !v ? 'not_sent' as const : v.status as ChangeView['status'], make = mayMake(p, c.kind)
  return { id: c.id, kind: c.kind, action: c.action, docNo: c.doc_no, name: c.name, recordId: c.record_id, status, requestId: req?.id ?? null, by: n.users.get(c.created_by)?.name ?? '',
    message: status === 'not_sent' ? c.action === 'new' ? 'This is new and was not sent for approval.' : 'This change was not sent for approval.' : status === 'approved' ? `${v!.message}. ${c.last_error ? `It could not be put to use: ${c.last_error}.` : ''}`.trim() : v!.message,
    lines: await changeLines(tx, p, c, took),
    actions: [...(decides ? ['approve', 'reject', 'send_back'] as const : []), ...(status === 'pending' && req!.requested_by === p.userId ? ['withdraw'] as const : []),
      ...(make && status !== 'pending' ? [status === 'approved' ? 'use' as const : 'send' as const, ...(c.action === 'change' ? ['drop' as const] : [])] : [])],
    ...(make && c.action === 'change' && status !== 'pending' && status !== 'approved' ? { proposed: hide(p, c.after) } : {}) }
}
/** What was entered, without what this person's role is never shown. */
const hide = (p: Principal, row: MasterRow): MasterRow => Object.fromEntries(Object.entries(row).filter(([k]) => !(BANK.has(k) && !can(p, 'finance', 'view')) && !(k === 'stdCost' && !seesStockCost(p))))

/** Send, put to use, or drop what waits on a record. */
export async function changeAct(tx: Tx, p: Principal, kind: MasterKind, key: string, act: 'send' | 'use' | 'drop', ip?: string): Promise<{ message: string }> {
  if (!mayMake(p, kind)) throw forbidden(`Your role cannot change ${kind}s.`)
  const v = await changeOn(tx, p, kind, key)
  if (!v) throw conflict('Nothing waits on this record any more. Open it again.')
  if (!v.actions.includes(act)) throw conflict(v.status === 'pending' ? v.message : 'That is not the next step any more. Open the record again.')
  const c = (await loadChange(tx, p.companyId, v.id))!
  if (act === 'drop') {
    await close(tx, p.companyId, c.id, 'dropped')
    await audit(tx, p, 'change_drop', kind, c.record_id, { fields: c.fields }, null, ip)
    return { message: 'The change was dropped. The values in use stay.' }
  }
  if (act === 'send') {
    // looked at under the rules in force now; the same version is sent again as a new one, so an old answer cannot count for it
    const n = await proc.names(tx, p.companyId), def = await ruled(tx, p, [kind, ...(kind === 'item' ? [] : [kind === 'customer' ? 'supplier' as const : 'customer' as const])])
    const hit = def ? await hitOf(tx, p, kind, { action: c.action, before: c.before, after: c.after, fields: c.fields, what: c.what }, def, n) : null
    if (def && hit) {
      await tx.query('UPDATE master_change SET version=version+1, process_snapshot_id=NULL, last_error=NULL WHERE company_id=$1 AND id=$2', [p.companyId, c.id])
      return { message: `Sent. It waits for ${await ask(tx, p, kind, c.id, hit, def, n, '', v.status, ip)} approval.` }
    }
  }
  await apply(tx, p, c, ip)
  return { message: c.action === 'new' ? `${c.name} can now be used on documents.` : `The change to ${c.name} is in use.` }
}
