import { randomUUID } from 'node:crypto'
import type { Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, conflict, forbidden, HttpError, isFullAdmin, isScreenBased, notFound, screenCan, type Perms, type Principal } from '../access.js'
import { D, Decimal } from '../money.js'
import { nextDocNo } from '../numbering.js'
import { postJournal, type PostLine } from '../ledger.js'
import { today } from '../stock.js'
import * as proc from '../process/engine.js'
import { calculate, type Earned } from './engine.js'
import { loadWorld } from './world.js'

/* Sales Commission Management (28 Dec): what is kept of the calculation, and what happens to it: approval sheets, settlements and
   the ledger. Every earning holds five amounts of its own (calculated, released, approved, settled, booked), and each step only
   ever moves the difference, so nothing is approved, booked or paid twice. */

/* ---------------- who may do what ---------------- */
type ScreenId = 'policies' | 'targets' | 'processing' | 'approvals' | 'settlements' | 'reports' | 'dashboard'
const ticked = (p: Principal, m: string, a: 'view' | 'create' | 'post' | 'export') => (p.perms as Record<string, string[] | undefined>)[m]?.includes(a) ?? false
const onScreen = (p: Principal, s: ScreenId, a: 'view' | 'create' | 'post' | 'export') => isScreenBased(p.perms) && screenCan(p.perms, `sales:commission-${s}`, a)
/** A sales manager by module: creates and posts in Sales. */
const manager = (p: Principal) => ticked(p, 'sales', 'create') && ticked(p, 'sales', 'post')
const boss = (p: Principal) => ticked(p, 'finance', 'post') || manager(p)
const everywhere = (p: Principal) => p.branches === 'all'

export interface Rights { all: boolean; policies: boolean; activate: boolean; process: boolean; adjust: boolean; approve: boolean; settle: boolean; settings: boolean; targets: boolean; export: boolean }
/** What this person may do with commission. Rules, calculation, approval and payment cover the whole company, so they need every branch;
 *  someone kept to some branches sees the commission of those branches. A salesperson sees only their own. */
export function rights(p: Principal): Rights {
  const w = everywhere(p)
  return {
    all: ticked(p, 'finance', 'view') || manager(p) || (['processing', 'approvals', 'settlements', 'reports'] as const).some(s => (['create', 'post', 'export'] as const).some(a => onScreen(p, s, a))),
    policies: w && (boss(p) || onScreen(p, 'policies', 'create')), activate: w && (boss(p) || onScreen(p, 'policies', 'post')),
    process: w && (boss(p) || onScreen(p, 'processing', 'create')), adjust: w && (boss(p) || onScreen(p, 'processing', 'post')),
    approve: w && (boss(p) || onScreen(p, 'approvals', 'post')), settle: w && (ticked(p, 'finance', 'post') || onScreen(p, 'settlements', 'post')),
    settings: w && (ticked(p, 'finance', 'post') || isFullAdmin(p)), targets: boss(p) || onScreen(p, 'targets', 'create'),
    export: ticked(p, 'finance', 'export') || ticked(p, 'sales', 'export') || ticked(p, 'reports', 'export') || onScreen(p, 'reports', 'export') || onScreen(p, 'dashboard', 'export'),
  }
}
export function need(p: Principal, right: keyof Rights, what: string) { if (!rights(p)[right]) throw forbidden(`Your role cannot ${what}.`) }
/** A SQL condition for the earnings this person may see (alias e): their own, or the branches they work in. */
export const seesSql = (p: Principal, e = 'e') => {
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`, own = `${e}.user_id = ${lit(p.userId)}`
  return !rights(p).all ? own : p.branches === 'all' ? 'true' : `(${own} OR ${e}.branch_id IN (${p.branches.length ? p.branches.map(lit).join(',') : `''`}))`
}
/** Nobody decides about or pays their own commission, except the Owner or a role with every right. */
const notOwn = (p: Principal, userId: string, doing: string) => { if (userId === p.userId && !isFullAdmin(p)) throw forbidden(`This is your own commission, so someone else has to ${doing} it.`) }

/* ---------------- settings ---------------- */
export type Stage = 'earned' | 'approved' | 'settled'
export interface Setting { expenseAccount: string; payableAccount: string; stage: Stage; settleBy: 'payroll' | 'payment'; auto: boolean; lastRunAt: string | null; version: number }
export async function setting(tx: Tx, companyId: string): Promise<Setting> {
  const s = (await tx.query(`SELECT s.expense_account, s.payable_account, COALESCE(s.stage,'approved') AS stage, COALESCE(s.settle_by,'payroll') AS settle_by, COALESCE(s.auto_calculate,true) AS auto, s.last_run_at, COALESCE(s.version,0) AS version,
      (SELECT code FROM account a WHERE a.company_id=c.id AND a.purpose='commission_expense' AND a.active LIMIT 1) AS exp, (SELECT code FROM account a WHERE a.company_id=c.id AND a.purpose='commission_payable' AND a.active LIMIT 1) AS pay
      FROM company c LEFT JOIN commission_setting s ON s.company_id=c.id WHERE c.id=$1`, [companyId])).rows[0]!
  return { expenseAccount: s.expense_account ?? s.exp ?? '', payableAccount: s.payable_account ?? s.pay ?? '', stage: s.stage, settleBy: s.settle_by, auto: s.auto, lastRunAt: s.last_run_at?.toISOString() ?? null, version: s.version }
}
export const lock = (tx: Tx, companyId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`commission:${companyId}`])

/* ---------------- the ledger ---------------- */
const signed = (account: string, v: Decimal, branchId: string): PostLine => v.gte(0) ? { account, debit: v, branchId } : { account, credit: v.neg(), branchId }
/** What the ledger should hold for one earning at the stage the company books commission. */
const STAGE_SQL: Record<Stage, string> = { earned: `CASE WHEN refused IS NOT NULL AND refused = released THEN approved ELSE released END`, approved: 'approved', settled: 'settled' }
/** Book the difference between what the ledger holds and what it should: Dr commission expense (on the salesman's department), Cr commission payable. */
export async function book(tx: Tx, who: { companyId: string; userId: string | null }, source: { type: string; id: string; narration: string }) {
  const s = await setting(tx, who.companyId), at = STAGE_SQL[s.stage]
  const rows = (await tx.query<{ branch_id: string; cc: string | null; amount: string }>(`SELECT branch_id, cc, sum(${at} - booked) AS amount FROM (SELECT c.*,
      (SELECT COALESCE(e.cost_centre, d.cost_centre) FROM employee e LEFT JOIN department d ON d.company_id=e.company_id AND d.name=e.department WHERE e.company_id=c.company_id AND e.user_id=c.user_id ORDER BY e.status, e.id LIMIT 1) AS cc
      FROM commission_earning c WHERE c.company_id=$1) c WHERE booked <> ${at} GROUP BY branch_id, cc ORDER BY branch_id, cc`, [who.companyId])).rows
  if (!rows.length) return null
  if (!s.expenseAccount || !s.payableAccount) throw badRequest('Choose the commission expense and payable accounts under Commission settings first.')
  const lines = rows.filter(r => !D(r.amount).isZero()).flatMap(r => [{ ...signed(s.expenseAccount, D(r.amount), r.branch_id), ccDefault: r.cc }, signed(s.payableAccount, D(r.amount).neg(), r.branch_id)])
  await tx.query(`UPDATE commission_earning SET booked = ${at}, updated_at=now() WHERE company_id=$1 AND booked <> ${at}`, [who.companyId])
  return lines.length ? postJournal(tx, { companyId: who.companyId, userId: who.userId as string, date: today(), branchId: rows[0]!.branch_id, sourceType: source.type, sourceId: source.id, narration: source.narration, lines }) : null
}

/* ---------------- calculation ---------------- */
const keyOf = (r: { policyId: string; start: string; userId: string; sellerId: string; kind: string; ref: string }) => [r.policyId, r.start, r.userId, r.sellerId, r.kind, r.ref].join('|')
interface Kept { id: string; policy_id: string; start: string; user_id: string; seller_id: string; kind: string; ref_id: string; version_no: number; calculated: string; released: string; waits: string; approved: string; settled: string; booked: string; used: boolean; hash: string }
const detailOf = (e: Earned) => ({ parts: e.parts, lines: e.lines, currency: e.currency, rate: e.rate, share: e.share, credit: e.credit, paidPct: e.paidPct, ...(e.logic ? { logic: e.logic } : {}), ...(e.calcOn ? { calcOn: e.calcOn } : {}), ...(e.payOn ? { payOn: e.payOn } : {}), ...(e.overhead ? { overhead: e.overhead } : {}) })
// key order of jsonb is not ours, so what is compared is written the same way on both sides
const hashOf = (e: Earned) => JSON.stringify([e.no, e.date, e.customerId, e.branchId, e.sales.toFixed(2), e.profit.toFixed(2), e.collected.toFixed(2), detailOf(e)])

/** Work commission out again from the books as they are now. Only periods in the range are written; approved amounts never change here. */
export async function runCalculation(tx: Tx, who: { companyId: string; userId: string | null }, x: { how: 'automatic' | 'manual' | 'recalculation'; from?: string | null; to?: string | null; reason?: string; ip?: string }) {
  const { companyId } = who
  await lock(tx, companyId)
  const world = await loadWorld(tx, companyId), result = calculate(world)
  const inRange = (start: string, end: string) => (!x.from || end >= x.from) && (!x.to || start <= x.to)
  const rows = new Map(result.earned.filter(e => inRange(e.period.start, e.period.end)).map(e => [keyOf({ policyId: e.policyId, start: e.period.start, userId: e.userId, sellerId: e.sellerId, kind: e.kind, ref: e.ref }), e]))
  const kept = (await tx.query<Kept & { end: string }>(`SELECT id, policy_id, to_char(period_start,'YYYY-MM-DD') AS start, to_char(period_end,'YYYY-MM-DD') AS end, user_id, seller_id, kind, ref_id, version_no, calculated, released, waits, approved, settled, booked, detail->>'hash' AS hash,
      EXISTS (SELECT 1 FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id) AS used FROM commission_earning e WHERE company_id=$1 AND policy_id IS NOT NULL FOR UPDATE`, [companyId])).rows.filter(r => inRange(r.start, r.end))
  const was = new Map(kept.map(r => [keyOf({ policyId: r.policy_id, start: r.start, userId: r.user_id, sellerId: r.seller_id, kind: r.kind, ref: r.ref_id }), r]))
  const put: object[] = [], gone: string[] = [], zeroed: string[] = []
  for (const [k, e] of rows) {
    const w = was.get(k), hash = hashOf(e)
    if (w && D(w.calculated).eq(e.calculated) && D(w.released).eq(e.released) && w.waits === e.waits && w.version_no === e.version && w.hash === hash) continue
    put.push({ id: w?.id ?? randomUUID(), policy_id: e.policyId, version_no: e.version, period_start: e.period.start, period_end: e.period.end, user_id: e.userId, seller_id: e.sellerId, kind: e.kind, ref_id: e.ref, doc_no: e.no, doc_date: e.date,
      customer_id: e.customerId || null, branch_id: e.branchId, sales: e.sales.toFixed(2), profit: e.profit.toFixed(2), collected: e.collected.toFixed(2), quantity: e.qty.toFixed(4), calculated: e.calculated.toFixed(2), released: e.released.toFixed(2), waits: e.waits, detail: { ...detailOf(e), hash } })
  }
  // a sale that no longer earns: its row goes, unless something was approved on it, which is then taken back on the next sheet
  for (const [k, w] of was) if (!rows.has(k)) {
    if (!w.used && D(w.approved).isZero() && D(w.settled).isZero() && D(w.booked).isZero()) gone.push(w.id)
    else if (!D(w.calculated).isZero() || !D(w.released).isZero()) zeroed.push(w.id)
  }
  for (let i = 0; i < put.length; i += 500) await tx.query(
    `INSERT INTO commission_earning (company_id, id, policy_id, version_no, period_start, period_end, user_id, seller_id, kind, ref_id, doc_no, doc_date, customer_id, branch_id, sales, profit, collected, quantity, calculated, released, waits, detail)
     SELECT $1, r.id, r.policy_id, r.version_no, r.period_start, r.period_end, r.user_id, r.seller_id, r.kind, r.ref_id, r.doc_no, r.doc_date, r.customer_id, r.branch_id, r.sales, r.profit, r.collected, r.quantity, r.calculated, r.released, r.waits, r.detail
       FROM jsonb_to_recordset($2::jsonb) AS r(id text, policy_id text, version_no int, period_start date, period_end date, user_id text, seller_id text, kind text, ref_id text, doc_no text, doc_date date, customer_id text, branch_id text,
            sales numeric, profit numeric, collected numeric, quantity numeric, calculated numeric, released numeric, waits text, detail jsonb)
     ON CONFLICT (company_id, id) DO UPDATE SET version_no=EXCLUDED.version_no, period_end=EXCLUDED.period_end, doc_no=EXCLUDED.doc_no, doc_date=EXCLUDED.doc_date, customer_id=EXCLUDED.customer_id, branch_id=EXCLUDED.branch_id, sales=EXCLUDED.sales,
       profit=EXCLUDED.profit, collected=EXCLUDED.collected, quantity=EXCLUDED.quantity, calculated=EXCLUDED.calculated, released=EXCLUDED.released, waits=EXCLUDED.waits, detail=EXCLUDED.detail, updated_at=now()`, [companyId, JSON.stringify(put.slice(i, i + 500))])
  if (gone.length) await tx.query('DELETE FROM commission_earning WHERE company_id=$1 AND id = ANY($2)', [companyId, gone])
  if (zeroed.length) await tx.query(`UPDATE commission_earning SET calculated=0, released=0, sales=0, profit=0, collected=0, quantity=0, waits='', updated_at=now() WHERE company_id=$1 AND id = ANY($2)`, [companyId, zeroed])
  const changed = put.length + gone.length + zeroed.length, total = [...rows.values()].reduce((s, e) => s.plus(e.calculated), D(0)), id = randomUUID()
  if (x.how !== 'automatic' || changed) {
    await tx.query(`INSERT INTO commission_calculation (company_id, id, how, period_from, period_to, reason, sales, changed, total, run_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [companyId, id, x.how, x.from ?? null, x.to ?? null, x.reason ?? '', rows.size, changed, total.toFixed(2), who.userId])
    if (who.userId) await audit(tx, who as Principal, x.how === 'recalculation' ? 'recalculate' : 'calculate', 'commission_calculation', id, null, { from: x.from ?? null, to: x.to ?? null, reason: x.reason || undefined, changed, total: total.toFixed(2) }, x.ip)
  }
  await tx.query(`INSERT INTO commission_setting (company_id, last_run_at) VALUES ($1, now()) ON CONFLICT (company_id) DO UPDATE SET last_run_at=now()`, [companyId])
  if (changed && (await setting(tx, companyId)).stage === 'earned') await book(tx, who, { type: 'commission_calculation', id, narration: 'Sales commission earned' })
  return { id, changed, sales: rows.size, total: total.toFixed(2), skipped: result.skipped.length }
}

/* ---------------- approval sheets ---------------- */
/** What may go on a sheet now: released and not approved yet, not turned down as it stands, and not on an open sheet. */
export const READY = `e.released <> e.approved AND (e.refused IS NULL OR e.refused <> e.released) AND NOT EXISTS (SELECT 1 FROM commission_sheet_line ol WHERE ol.company_id=e.company_id AND ol.earning_id=e.id AND ol.open)`

export interface Sheet { id: string; docNo: string; date: string; userId: string; salesman: string; status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected'; total: string; note: string; reason: string; version: number; createdBy: string | null; createdByName: string | null; submittedBy: string | null; submittedByName: string | null; submittedAt: string | null; decidedBy: string | null; decidedByName: string | null; decidedAt: string | null; sales: number; changed: boolean; journals: string[]; actions: string[]; approval?: proc.ApprovalView }
const SHEET = `s.id, s.doc_no AS "docNo", to_char(s.doc_date,'YYYY-MM-DD') AS date, s.user_id AS "userId", u.name AS salesman, s.status, s.total, s.note, s.reason, s.version, s.created_by AS "createdBy", cu.name AS "createdByName", s.submitted_by AS "submittedBy", su.name AS "submittedByName",
    to_char(s.submitted_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "submittedAt", s.decided_by AS "decidedBy", du.name AS "decidedByName", to_char(s.decided_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "decidedAt",
    (SELECT count(*)::int FROM commission_sheet_line l WHERE l.company_id=s.company_id AND l.sheet_id=s.id) AS sales,
    (s.status IN ('Draft','Submitted') AND EXISTS (SELECT 1 FROM commission_sheet_line l JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id WHERE l.company_id=s.company_id AND l.sheet_id=s.id AND l.open AND e.released - e.approved <> l.amount)) AS changed,
    ARRAY(SELECT j.doc_no FROM journal j WHERE j.company_id=s.company_id AND j.source_type='commission_sheet' AND j.source_id=s.id ORDER BY 1) AS journals
  FROM commission_sheet s JOIN app_user u ON u.company_id=s.company_id AND u.id=s.user_id LEFT JOIN app_user cu ON cu.company_id=s.company_id AND cu.id=s.created_by LEFT JOIN app_user su ON su.company_id=s.company_id AND su.id=s.submitted_by LEFT JOIN app_user du ON du.company_id=s.company_id AND du.id=s.decided_by`
export function sheetActions(p: Principal, s: Pick<Sheet, 'status' | 'userId' | 'submittedBy'> & { changed?: boolean }): string[] {
  const r = rights(p), full = isFullAdmin(p)
  if (s.status === 'Draft') return r.process ? ['submit', 'refresh', 'discard'].filter(a => a !== 'refresh' || s.changed) : []
  if (s.status === 'Submitted') return [...(r.approve && (full || (s.userId !== p.userId && s.submittedBy !== p.userId)) ? ['approve', 'reject'] : []), ...(r.process ? ['recall'] : [])]
  if (s.status === 'Rejected') return []
  return []
}
/** The sheets this person may see; someone kept to some branches sees none but their own, since a sheet covers every branch. */
export async function sheets(tx: Tx, p: Principal, ids?: string[]): Promise<Sheet[]> {
  const all = rights(p).all && everywhere(p)
  const rows = (await tx.query<Sheet>(`SELECT ${SHEET} WHERE s.company_id=$1 AND ($2 OR (s.user_id=$3 AND s.status IN ('Submitted','Approved','Rejected'))) AND ($4::text[] IS NULL OR s.id = ANY($4)) ORDER BY s.created_at DESC, s.doc_no DESC LIMIT 5000`, [p.companyId, all, p.userId, ids ?? null])).rows
    .map(s => ({ ...s, actions: sheetActions(p, s) }))
  // a rule of Process Setup may ask for approvals before the commission approval itself
  const got = await proc.decorate(tx, p, 'commission', rows)
  return got.map(s => ({ ...s, actions: s.actions.map(a => a === 'submit_approval' ? 'submit' : a).filter(a => !(s.approval?.status === 'pending' && ['refresh', 'discard'].includes(a))) }))
}
export async function sheet(tx: Tx, p: Principal, id: string, keep = false): Promise<Sheet> {
  if (keep) await tx.query('SELECT 1 FROM commission_sheet WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const s = (await sheets(tx, p, [id]))[0]
  if (!s) throw notFound('Approval sheet')
  return s
}
async function fill(tx: Tx, companyId: string, id: string, userId: string, x: { from?: string | null; to?: string | null; earningIds?: string[] }) {
  const n = (await tx.query(`INSERT INTO commission_sheet_line (company_id, sheet_id, earning_id, amount, version_no)
      SELECT e.company_id, $2, e.id, e.released - e.approved, e.version_no FROM commission_earning e WHERE e.company_id=$1 AND e.user_id=$3 AND ${READY} AND ($4::date IS NULL OR e.period_end >= $4) AND ($5::date IS NULL OR e.period_start <= $5) AND ($6::text[] IS NULL OR e.id = ANY($6))`,
    [companyId, id, userId, x.from ?? null, x.to ?? null, x.earningIds ?? null])).rowCount
  await tx.query('UPDATE commission_sheet s SET total = COALESCE((SELECT sum(l.amount) FROM commission_sheet_line l WHERE l.company_id=s.company_id AND l.sheet_id=s.id), 0), version = version + 1 WHERE s.company_id=$1 AND s.id=$2', [companyId, id])
  return n ?? 0
}
/** One draft sheet for each salesman with commission ready for approval. */
export async function prepareSheets(tx: Tx, p: Principal, x: { userIds?: string[]; from?: string | null; to?: string | null; note?: string }, ip?: string): Promise<Sheet[]> {
  need(p, 'process', 'prepare commission for approval')
  await lock(tx, p.companyId)
  const users = (await tx.query<{ user_id: string }>(`SELECT DISTINCT e.user_id FROM commission_earning e WHERE e.company_id=$1 AND ${READY} AND ($2::text[] IS NULL OR e.user_id = ANY($2)) AND ($3::date IS NULL OR e.period_end >= $3) AND ($4::date IS NULL OR e.period_start <= $4) ORDER BY 1`,
    [p.companyId, x.userIds?.length ? x.userIds : null, x.from ?? null, x.to ?? null])).rows
  if (!users.length) throw conflict('Nothing is ready for approval: it is either approved, on a sheet already, or still waiting to be released.')
  const ids: string[] = []
  for (const u of users) {
    const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'CMA', today())
    await tx.query(`INSERT INTO commission_sheet (company_id, id, doc_no, doc_date, user_id, total, note, created_by) VALUES ($1,$2,$3,$4,$5,0,$6,$7)`, [p.companyId, id, docNo, today(), u.user_id, x.note ?? '', p.userId])
    await fill(tx, p.companyId, id, u.user_id, x)
    await proc.pin(tx, p, 'commission', id, '')
    ids.push(id)
  }
  const out = await sheets(tx, p, ids)
  for (const s of out) await audit(tx, p, 'create', 'commission_sheet', s.id, null, { docNo: s.docNo, salesman: s.salesman, total: s.total, sales: s.sales }, ip)
  return out
}
const act = (s: Sheet, action: string) => { if (!s.actions.includes(action)) throw s.status === 'Draft' || s.status === 'Submitted' ? forbidden(s.approval?.status === 'pending' ? s.approval.message : `You cannot ${action} ${s.docNo}.`) : conflict(`${s.docNo} is already ${s.status.toLowerCase()}.`) }

/** Take what is on the sheet as it stands now: the same sales, with today's figures. */
async function refresh(tx: Tx, p: Principal, s: Sheet, ip?: string) {
  const on = (await tx.query<{ earning_id: string }>('DELETE FROM commission_sheet_line WHERE company_id=$1 AND sheet_id=$2 RETURNING earning_id', [p.companyId, s.id])).rows.map(r => r.earning_id)
  await fill(tx, p.companyId, s.id, s.userId, { earningIds: on })
  await proc.cancelPending(tx, p, 'commission', s.id, 'the figures were taken again', ip)
  const now = await sheet(tx, p, s.id)
  await audit(tx, p, 'refresh', 'commission_sheet', s.id, { total: s.total }, { total: now.total }, ip)
  return now
}
export async function submitSheet(tx: Tx, p: Principal, id: string, note: string, ip?: string, byApproval = false): Promise<Sheet> {
  await lock(tx, p.companyId)
  let s = await sheet(tx, p, id, true)
  if (!byApproval) act(s, 'submit')
  if (s.status !== 'Draft') throw conflict(`${s.docNo} is already ${s.status.toLowerCase()}.`)
  if (s.changed) { if (byApproval) throw conflict('Its figures changed since it was sent. Send it again.'); s = await refresh(tx, p, s, ip) }
  if (!s.sales) throw conflict(`${s.docNo} has nothing left to approve. Discard it.`)
  const gate = await proc.gateState(tx, p, 'commission', id)
  if (gate.needs?.status === 'required') { await proc.submit(tx, p, 'commission', id, true, note, ip); return sheet(tx, p, id) }
  if (gate.needs) throw conflict(gate.needs.message)
  await tx.query(`UPDATE commission_sheet SET status='Submitted', submitted_by=$3, submitted_at=now(), note=CASE WHEN $4 <> '' THEN $4 ELSE note END WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, note])
  await audit(tx, p, 'submit', 'commission_sheet', id, { status: 'Draft' }, { status: 'Submitted', total: s.total }, ip)
  return sheet(tx, p, id)
}
export async function decideSheet(tx: Tx, p: Principal, id: string, yes: boolean, reason: string, ip?: string): Promise<Sheet> {
  await lock(tx, p.companyId)
  const s = await sheet(tx, p, id, true)
  if (s.status !== 'Submitted') throw conflict(s.status === 'Draft' ? `${s.docNo} is not submitted yet.` : `${s.docNo} is already ${s.status.toLowerCase()}.`)
  need(p, 'approve', 'approve commission')
  notOwn(p, s.userId, 'decide')
  if (s.submittedBy === p.userId && !isFullAdmin(p)) throw forbidden('You sent this sheet. Someone else approves it.')
  if (!yes) {
    if (reason.trim().length < 3) throw badRequest('Say why it is rejected.')
    await tx.query(`UPDATE commission_earning e SET refused = e.released, updated_at=now() FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND e.company_id=$1 AND l.sheet_id=$2 AND l.open`, [p.companyId, id])
  } else {
    if (s.changed) throw conflict(`The figures of ${s.docNo} changed since it was sent: a payment, a return or a sale was changed. Take it back to draft, refresh it and submit it again.`)
    // the period stays with the version it was approved on
    await tx.query(`INSERT INTO commission_period_version (company_id, policy_id, period_start, version_no, set_by) SELECT DISTINCT ON (e.policy_id, e.period_start) e.company_id, e.policy_id, e.period_start, e.version_no, $3 FROM commission_earning e JOIN commission_sheet_line l ON l.company_id=e.company_id AND l.earning_id=e.id
        WHERE e.company_id=$1 AND l.sheet_id=$2 AND e.policy_id IS NOT NULL ON CONFLICT (company_id, policy_id, period_start) DO NOTHING`, [p.companyId, id, p.userId])
    await tx.query(`UPDATE commission_earning e SET approved = e.approved + l.amount, refused = NULL, updated_at=now() FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND e.company_id=$1 AND l.sheet_id=$2 AND l.open`, [p.companyId, id])
  }
  await tx.query('UPDATE commission_sheet_line SET open=false WHERE company_id=$1 AND sheet_id=$2', [p.companyId, id])
  await tx.query(`UPDATE commission_sheet SET status=$3, decided_by=$4, decided_at=now(), reason=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, id, yes ? 'Approved' : 'Rejected', p.userId, reason.trim()])
  const j = await book(tx, p, { type: 'commission_sheet', id, narration: `Sales commission ${s.docNo}: ${s.salesman}` })
  await audit(tx, p, yes ? 'approve' : 'reject', 'commission_sheet', id, { status: 'Submitted' }, { status: yes ? 'Approved' : 'Rejected', docNo: s.docNo, salesman: s.salesman, total: s.total, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(j ? { journal: j.docNo } : {}) }, ip)
  return sheet(tx, p, id)
}
export const mayDecideSheet = async (tx: Tx, p: Principal, id: string) => (await sheet(tx, p, id)).actions.includes('approve')
export async function sheetStep(tx: Tx, p: Principal, id: string, step: 'refresh' | 'recall' | 'discard', reason: string, ip?: string) {
  await lock(tx, p.companyId)
  const s = await sheet(tx, p, id, true)
  act(s, step)
  if (step === 'refresh') return refresh(tx, p, s, ip)
  if (step === 'recall') {
    await tx.query(`UPDATE commission_sheet SET status='Draft', submitted_by=NULL, submitted_at=NULL, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id])
    await audit(tx, p, 'recall', 'commission_sheet', id, { status: 'Submitted' }, { status: 'Draft', ...(reason ? { reason } : {}) }, ip)
    return sheet(tx, p, id)
  }
  await proc.cancelPending(tx, p, 'commission', id, 'the sheet was discarded', ip)
  await tx.query('DELETE FROM commission_sheet WHERE company_id=$1 AND id=$2', [p.companyId, id])
  await audit(tx, p, 'delete', 'commission_sheet', id, { docNo: s.docNo, salesman: s.salesman, total: s.total }, null, ip)
  return null
}

/* ---------------- settlements ---------------- */
export interface Settlement { id: string; docNo: string; date: string; userId: string; salesman: string; method: 'payroll' | 'payment'; status: 'Draft' | 'Submitted' | 'Paid' | 'Cancelled'; total: string; bankAccount: string | null; bankName: string | null; reference: string; note: string; reason: string; payrollNo: string | null; payrollId: string | null; createdByName: string | null; journals: string[]; changed: boolean; actions: string[] }
const settlementActions = (p: Principal, s: Pick<Settlement, 'status' | 'userId' | 'method' | 'payrollId' | 'date'>) => !rights(p).settle || (s.userId === p.userId && !isFullAdmin(p)) ? []
  : s.status === 'Draft' ? [...(s.date <= today() ? ['submit'] : []), 'edit', 'discard'] : s.status === 'Submitted' || (s.status === 'Paid' && s.method === 'payment') ? ['cancel'] : []
export async function settlements(tx: Tx, p: Principal, ids?: string[]): Promise<Settlement[]> {
  const all = rights(p).all && everywhere(p)
  return (await tx.query<Settlement>(`SELECT s.id, s.doc_no AS "docNo", to_char(s.doc_date,'YYYY-MM-DD') AS date, s.user_id AS "userId", u.name AS salesman, s.method, s.status, s.total, s.bank_account AS "bankAccount", b.bank_name AS "bankName", s.reference, s.note, s.reason, r.doc_no AS "payrollNo", r.id AS "payrollId", cu.name AS "createdByName",
      ARRAY(SELECT j.doc_no FROM journal j WHERE j.company_id=s.company_id AND j.source_type LIKE 'commission_settlement%' AND j.source_id=s.id ORDER BY j.posted_at, 1) AS journals,
      (s.status='Draft' AND EXISTS (SELECT 1 FROM commission_settlement_line l JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id WHERE l.company_id=s.company_id AND l.settlement_id=s.id AND e.approved - e.settled <> l.amount)) AS changed
     FROM commission_settlement s JOIN app_user u ON u.company_id=s.company_id AND u.id=s.user_id LEFT JOIN app_user cu ON cu.company_id=s.company_id AND cu.id=s.created_by LEFT JOIN payroll_run r ON r.company_id=s.company_id AND r.id=s.paid_run_id
       LEFT JOIN LATERAL (SELECT bank_name FROM bank_account x WHERE x.company_id=s.company_id AND x.account=s.bank_account LIMIT 1) b ON true
    WHERE s.company_id=$1 AND ($2 OR (s.user_id=$3 AND s.status <> 'Draft')) AND ($4::text[] IS NULL OR s.id = ANY($4)) ORDER BY s.created_at DESC, s.doc_no DESC LIMIT 5000`, [p.companyId, all, p.userId, ids ?? null])).rows.map(s => ({ ...s, actions: settlementActions(p, s) }))
}
export async function settlement(tx: Tx, p: Principal, id: string, keep = false) {
  if (keep) await tx.query('SELECT 1 FROM commission_settlement WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const s = (await settlements(tx, p, [id]))[0]
  if (!s) throw notFound('Settlement')
  return s
}
const dmy = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const DUE = `e.approved <> e.settled AND NOT EXISTS (SELECT 1 FROM commission_settlement_line ol WHERE ol.company_id=e.company_id AND ol.earning_id=e.id AND ol.open)`
/** What each salesman is owed: approved, not settled and not on an open settlement; and whether payroll can pay them. */
export async function owed(tx: Tx, p: Principal) {
  return (await tx.query<{ userId: string; salesman: string; amount: string; sales: number; employee: boolean; payOn: string | null }>(`SELECT e.user_id AS "userId", u.name AS salesman, sum(e.approved - e.settled) AS amount, count(*)::int AS sales, max(e.detail->>'payOn') AS "payOn",
      EXISTS (SELECT 1 FROM employee x WHERE x.company_id=e.company_id AND x.user_id=e.user_id AND x.status='Active') AS employee
     FROM commission_earning e JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id WHERE e.company_id=$1 AND ${DUE} AND ($2 OR e.user_id=$3) GROUP BY e.company_id, e.user_id, u.name HAVING sum(e.approved - e.settled) <> 0 ORDER BY u.name`,
    [p.companyId, rights(p).all && everywhere(p), p.userId])).rows
}
export interface SettleIn { userIds: string[]; method: 'payroll' | 'payment'; date: string; bankAccount: string | null; reference: string; note: string }
async function checkSettle(tx: Tx, p: Principal, x: Omit<SettleIn, 'userIds'>, userId: string, payOn: string | null = null) {
  // it may be prepared ahead for the payment day of the policy, and submitted once that day has come
  if (x.date > today() && !(payOn && x.date <= payOn)) throw badRequest(payOn && payOn > today() ? `The date cannot be after the payment day, ${dmy(payOn)}.` : 'The date cannot be in the future.')
  if (x.method === 'payment') {
    const b = (await tx.query<{ active: boolean; currency: string; base: string; cash: boolean }>(`SELECT a.active, COALESCE((SELECT currency FROM bank_account b WHERE b.company_id=a.company_id AND b.account=a.code LIMIT 1), c.base_currency) AS currency, c.base_currency AS base, EXISTS (SELECT 1 FROM bank_account b WHERE b.company_id=a.company_id AND b.account=a.code AND b.active) OR a.purpose='cash' AS cash
        FROM account a JOIN company c ON c.id=a.company_id WHERE a.company_id=$1 AND a.code=$2`, [p.companyId, x.bankAccount ?? ''])).rows[0]
    if (!b?.active || !b.cash) throw badRequest('Choose the bank or cash account it is paid from.')
    if (b.currency !== b.base) throw badRequest(`Commission is paid in ${b.base}. Choose a ${b.base} account.`)
  } else if (!(await tx.query(`SELECT 1 FROM employee WHERE company_id=$1 AND user_id=$2 AND status='Active'`, [p.companyId, userId])).rowCount) {
    const name = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, userId])).rows[0]?.name ?? 'This salesman'
    throw conflict(`${name} has no active employee record linked to their sign-in, so payroll cannot pay them. Pay them from the bank instead, or link the employee first.`)
  }
}
export async function prepareSettlements(tx: Tx, p: Principal, x: SettleIn, ip?: string): Promise<Settlement[]> {
  need(p, 'settle', 'settle commission')
  await lock(tx, p.companyId)
  const due = await owed(tx, p), ids: string[] = []
  for (const userId of [...new Set(x.userIds)]) {
    notOwn(p, userId, 'settle')
    const o = due.find(d => d.userId === userId)
    if (!o) throw conflict('One of them has no approved commission left to settle. Look at the list again.')
    if (!D(o.amount).gt(0)) throw conflict(`${o.salesman} owes ${D(o.amount).neg().toFixed(2)} back. It comes off their next commission.`)
    await checkSettle(tx, p, x, userId, o.payOn)
    const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'CMS', x.date)
    await tx.query(`INSERT INTO commission_settlement (company_id, id, doc_no, doc_date, user_id, method, total, bank_account, reference, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [p.companyId, id, docNo, x.date, userId, x.method, D(o.amount).toFixed(2), x.method === 'payment' ? x.bankAccount : null, x.reference, x.note, p.userId])
    await tx.query(`INSERT INTO commission_settlement_line (company_id, settlement_id, earning_id, amount) SELECT e.company_id, $2, e.id, e.approved - e.settled FROM commission_earning e WHERE e.company_id=$1 AND e.user_id=$3 AND ${DUE}`, [p.companyId, id, userId])
    await audit(tx, p, 'create', 'commission_settlement', id, null, { docNo, salesman: o.salesman, total: o.amount, method: x.method, date: x.date }, ip)
    ids.push(id)
  }
  return settlements(tx, p, ids)
}
export async function editSettlement(tx: Tx, p: Principal, id: string, x: Omit<SettleIn, 'userIds'>, ip?: string) {
  const s = await settlement(tx, p, id, true)
  if (!s.actions.includes('edit')) throw s.status === 'Draft' ? forbidden('Your role cannot change this settlement.') : conflict(`${s.docNo} is already ${s.status.toLowerCase()}.`)
  const payOn = (await tx.query<{ d: string | null }>(`SELECT max(e.detail->>'payOn') AS d FROM commission_settlement_line l JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id WHERE l.company_id=$1 AND l.settlement_id=$2`, [p.companyId, id])).rows[0]?.d ?? null
  await checkSettle(tx, p, x, s.userId, payOn)
  await tx.query(`UPDATE commission_settlement SET method=$3, doc_date=$4, bank_account=$5, reference=$6, note=$7 WHERE company_id=$1 AND id=$2`, [p.companyId, id, x.method, x.date, x.method === 'payment' ? x.bankAccount : null, x.reference, x.note])
  await audit(tx, p, 'update', 'commission_settlement', id, { method: s.method, date: s.date, bankAccount: s.bankAccount, reference: s.reference, note: s.note }, x, ip)
  return settlement(tx, p, id)
}
const byBranch = async (tx: Tx, companyId: string, id: string) => (await tx.query<{ branch_id: string; amount: string }>(`SELECT e.branch_id, sum(l.amount) AS amount FROM commission_settlement_line l JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id
    WHERE l.company_id=$1 AND l.settlement_id=$2 GROUP BY e.branch_id HAVING sum(l.amount) <> 0 ORDER BY 1`, [companyId, id])).rows.map(r => ({ branchId: r.branch_id, amount: D(r.amount) }))
/** Clear what is owed in the branches that owe it, paid by one branch: the others owe that one. */
const clearing = (account: string, payer: string, shares: { branchId: string; amount: Decimal }[], sign = 1): PostLine[] => shares.flatMap(({ branchId, amount }) => {
  const v = amount.mul(sign), inter = (b: string, x: Decimal): PostLine => x.gte(0) ? { purpose: 'inter_branch', debit: x, branchId: b } : { purpose: 'inter_branch', credit: x.neg(), branchId: b }
  return [signed(account, v, branchId), ...(branchId === payer ? [] : [inter(branchId, v.neg()), inter(payer, v)])]
})
export async function settlementStep(tx: Tx, p: Principal, id: string, step: 'submit' | 'discard' | 'cancel', reason: string, ip?: string) {
  await lock(tx, p.companyId)
  const s = await settlement(tx, p, id, true), was = s.status
  if (step === 'submit' && was === 'Draft' && s.date > today() && s.actions.includes('edit')) throw conflict(`${s.docNo} is dated ${dmy(s.date)}. Submit it on that day, or change its date to pay it sooner.`)
  if (!s.actions.includes(step)) throw (step === 'cancel' ? was === 'Submitted' || was === 'Paid' : was === 'Draft') ? forbidden(s.method === 'payroll' && s.payrollNo ? `${s.docNo} is paid with ${s.payrollNo}.` : `You cannot ${step} ${s.docNo}.`) : conflict(`${s.docNo} is already ${was.toLowerCase()}.`)
  if (step === 'discard') {
    await tx.query('DELETE FROM commission_settlement WHERE company_id=$1 AND id=$2', [p.companyId, id])
    await audit(tx, p, 'delete', 'commission_settlement', id, { docNo: s.docNo, salesman: s.salesman, total: s.total }, null, ip)
    return null
  }
  const move = (sign: 1 | -1) => tx.query(`UPDATE commission_earning e SET settled = e.settled + l.amount * $3, updated_at=now() FROM commission_settlement_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND e.company_id=$1 AND l.settlement_id=$2`, [p.companyId, id, sign])
  const shares = await byBranch(tx, p.companyId, id), date = today()
  const payerOf = async () => (await tx.query<{ branch_id: string | null }>('SELECT branch_id FROM bank_account WHERE company_id=$1 AND account=$2 LIMIT 1', [p.companyId, s.bankAccount])).rows[0]?.branch_id ?? shares[0]!.branchId
  if (step === 'submit') {
    if (s.changed) throw conflict(`What ${s.salesman} is owed changed since ${s.docNo} was made. Discard it and make it again.`)
    await checkSettle(tx, p, s, s.userId)
    await move(1)
    await tx.query('UPDATE commission_settlement_line SET open=false WHERE company_id=$1 AND settlement_id=$2', [p.companyId, id])
    const account = (await setting(tx, p.companyId)).payableAccount
    // a company that books commission when it is settled has the expense booked here first
    await book(tx, p, { type: 'commission_settlement', id, narration: `Sales commission ${s.docNo}: ${s.salesman}` })
    let journal: string | undefined
    if (s.method === 'payment') {
      const payer = await payerOf()
      journal = (await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: s.date, branchId: payer, sourceType: 'commission_settlement', sourceId: id, narration: `Commission paid to ${s.salesman} (${s.docNo})${s.reference ? `, ref ${s.reference}` : ''}`,
        lines: [...clearing(account, payer, shares), { account: s.bankAccount!, credit: D(s.total), branchId: payer }] }))?.docNo
    }
    await tx.query(`UPDATE commission_settlement SET status=$3, submitted_by=$4, submitted_at=now(), payable_account=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, id, s.method === 'payment' ? 'Paid' : 'Submitted', p.userId, account])
    await audit(tx, p, 'submit', 'commission_settlement', id, { status: 'Draft' }, { status: s.method === 'payment' ? 'Paid' : 'Submitted', docNo: s.docNo, total: s.total, method: s.method, ...(journal ? { journal } : {}) }, ip)
  } else {
    if (reason.trim().length < 3) throw badRequest('Say why it is cancelled.')
    await move(-1)
    if (s.method === 'payment') {
      const payer = await payerOf(), account = (await tx.query<{ a: string }>('SELECT payable_account AS a FROM commission_settlement WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]!.a
      await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: payer, sourceType: 'commission_settlement_cancel', sourceId: id, narration: `Cancelled: commission paid to ${s.salesman} (${s.docNo}): ${reason.trim()}`,
        lines: [...clearing(account, payer, shares, -1), { account: s.bankAccount!, debit: D(s.total), branchId: payer }] })
    }
    await tx.query(`UPDATE commission_settlement SET status='Cancelled', reason=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, reason.trim()])
    await book(tx, p, { type: 'commission_settlement_cancel', id, narration: `Cancelled: sales commission ${s.docNo}: ${s.salesman}` })
    await audit(tx, p, 'cancel', 'commission_settlement', id, { status: was }, { status: 'Cancelled', reason: reason.trim() }, ip)
  }
  return settlement(tx, p, id)
}

/* ---------------- payroll ---------------- */
export interface ForPayroll { id: string; userId: string; total: string }
/** Settlements sent to payroll and not paid yet, dated in the month or before. */
export const forPayroll = async (tx: Tx, companyId: string, monthEnd: string) => (await tx.query<ForPayroll>(`SELECT id, user_id AS "userId", total FROM commission_settlement WHERE company_id=$1 AND method='payroll' AND status='Submitted' AND paid_run_id IS NULL AND doc_date <= $2`, [companyId, monthEnd])).rows
/** Payroll pays a settlement: what is owed is cleared in the branches that owe it, for the branch that pays the salary. */
export async function payWithPayroll(tx: Tx, companyId: string, id: string, runId: string, payer: string): Promise<PostLine[]> {
  const a = (await tx.query<{ a: string }>(`UPDATE commission_settlement SET status='Paid', paid_run_id=$3 WHERE company_id=$1 AND id=$2 AND status='Submitted' AND paid_run_id IS NULL RETURNING payable_account AS a`, [companyId, id, runId])).rows[0]
  if (!a) throw new HttpError(409, 'A commission settlement was changed since this payroll was made. Recalculate it.', 'conflict')
  return clearing(a.a, payer, await byBranch(tx, companyId, id))
}
export type { Perms }
