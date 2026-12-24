import type { Tx } from './db.js'
import { badRequest, canBranch, forbidden, notFound, requireBranch, type Principal } from './access.js'

/*
 * Who sees which CRM record (CRM BRD, stage 0). One rule for leads, deals, activities and enquiries, used by every list,
 * panel, search, register, history and save:
 *
 * 1. Branch: a record belongs to a branch, and is seen by users of that branch. A record with no branch is seen by every
 *    branch (as all of them were before), and a user always sees the records that are theirs, whatever the branch.
 * 2. Role: a role sees all the records of its branches, those of the teams the user manages, or only the user's own
 *    ("own" includes records nobody owns yet that the user recorded).
 *
 * An activity is also seen by whoever sees the lead or the deal it is about, so its history is complete.
 */
export type CrmTable = 'crm_lead' | 'deal' | 'crm_activity' | 'enquiry' | 'crm_ticket'
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`
const MY_TEAMS = (p: Principal, c: string) => `SELECT tm.user_id FROM crm_team t JOIN crm_team_member tm ON tm.company_id=t.company_id AND tm.team_id=t.id WHERE t.company_id=${c} AND t.active AND t.manager_id=${lit(p.userId)}`

/** The rule for one alias (a table with company_id, branch_id, owner_id and created_by), or '' when this person sees every record.
 *  A deal also belongs to the people working on it beside its owner, and a complaint to the team that looks after it. */
function rule(p: Principal, a: string, table: CrmTable): string {
  const helps = table === 'deal' ? ` OR EXISTS (SELECT 1 FROM deal_member dm WHERE dm.company_id=${a}.company_id AND dm.deal_id=${a}.id AND dm.user_id=${lit(p.userId)})`
    : table === 'crm_ticket' ? ` OR EXISTS (SELECT 1 FROM crm_team t LEFT JOIN crm_team_member tm ON tm.company_id=t.company_id AND tm.team_id=t.id WHERE t.company_id=${a}.company_id AND t.id=${a}.team_id AND t.active AND (t.manager_id=${lit(p.userId)} OR tm.user_id=${lit(p.userId)}))` : ''
  const mine = `${a}.owner_id=${lit(p.userId)}${helps}`
  const parts: string[] = []
  if (p.branches !== 'all') parts.push(`(${a}.branch_id IS NULL${p.branches.length ? ` OR ${a}.branch_id IN (${p.branches.map(lit).join(',')})` : ''} OR ${mine})`)
  const own = `${mine} OR (${a}.owner_id IS NULL AND ${a}.created_by=${lit(p.userId)})`
  if (p.crmScope === 'own') parts.push(`(${own})`)
  if (p.crmScope === 'team') parts.push(`(${own} OR ${a}.owner_id IN (${MY_TEAMS(p, `${a}.company_id`)}))`)
  return parts.join(' AND ')
}
/** A SQL condition (starting with AND) that keeps only the records this person may see; empty when they may see all. */
export function crmSql(p: Principal, alias: string, table: CrmTable): string {
  const r = rule(p, alias, table)
  if (!r) return ''
  if (table !== 'crm_activity') return ` AND ${r}`
  return ` AND ((${r})
    OR (${alias}.rel_kind='lead' AND EXISTS (SELECT 1 FROM crm_lead vl WHERE vl.company_id=${alias}.company_id AND vl.id=${alias}.rel_id AND (${rule(p, 'vl', 'crm_lead')})))
    OR (${alias}.rel_kind='deal' AND EXISTS (SELECT 1 FROM deal vd WHERE vd.company_id=${alias}.company_id AND vd.id=${alias}.rel_id AND (${rule(p, 'vd', 'deal')}))))`
}
/** May this person see that one record? */
export async function crmVisible(tx: Tx, p: Principal, table: CrmTable, id: string): Promise<boolean> {
  const sql = crmSql(p, 'x', table)
  return !sql || !!(await tx.query(`SELECT 1 FROM ${table} x WHERE x.company_id=$1 AND x.id=$2${sql}`, [p.companyId, id])).rowCount
}
/** A record this person may not see is not found, whichever way its id was learned. */
export async function requireCrm(tx: Tx, p: Principal, table: CrmTable, id: string, what: string) {
  if (!(await crmVisible(tx, p, table, id))) throw notFound(what)
}

/* ---- the owner ---- */

export interface Owner { id: string | null; name: string }
export const NOBODY: Owner = { id: null, name: 'Unassigned' }
/** The one active user of that name: the full name, or the first name when a single word was given. */
export async function userByName(tx: Tx, companyId: string, name: string): Promise<{ id: string; name: string } | null> {
  const n = name.trim()
  if (!n) return null
  const find = async (cond: string) => (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM app_user u WHERE u.company_id=$1 AND u.active AND ${cond} LIMIT 2`, [companyId, n])).rows
  const full = await find('lower(btrim(u.name))=lower($2)')
  if (full.length) return full.length === 1 ? full[0]! : null
  if (/\s/.test(n)) return null
  const first = await find(`lower(split_part(btrim(u.name), ' ', 1))=lower($2)`)
  return first.length === 1 ? first[0]! : null
}
/** The users this person may give records to: null means anyone. */
export async function ownersAllowed(tx: Tx, p: Principal): Promise<string[] | null> {
  if (p.crmScope === 'own') return [p.userId]
  if (p.crmScope !== 'team') return null
  return [...new Set([p.userId, ...(await tx.query<{ user_id: string }>(MY_TEAMS(p, '$1'), [p.companyId])).rows.map(r => r.user_id)])]
}
/**
 * Who a record goes to. `ownerId` is a user; `owner` a name, as older forms and integrations send it (kept as typed when it
 * is no user's, so nothing sent before is refused). Someone limited to their own or their team's records can only give
 * them to those people, and a record they leave without an owner is theirs; an owner that is already there may stay.
 */
export async function ownerFor(tx: Tx, p: Principal, b: { ownerId?: string | null; owner?: string | null }, cur?: Owner): Promise<Owner> {
  const typed = (b.owner ?? '').trim()
  let out: Owner
  if (b.ownerId) {
    const u = (await tx.query<{ id: string; name: string; active: boolean }>('SELECT id, name, active FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, b.ownerId])).rows[0]
    if (!u || (!u.active && cur?.id !== u.id)) throw badRequest('Choose the owner from the list of users.')
    out = { id: u.id, name: u.name.slice(0, 80) }
  } else if (!typed || typed === 'Unassigned') out = p.crmScope ? { id: p.userId, name: p.name.slice(0, 80) } : NOBODY
  else if (cur && typed === cur.name) out = cur
  else {
    const u = await userByName(tx, p.companyId, typed)
    out = u ? { id: u.id, name: u.name.slice(0, 80) } : { id: null, name: typed }
  }
  if (cur && out.id === cur.id && out.name === cur.name) return cur
  const allowed = await ownersAllowed(tx, p)
  if (allowed && !(out.id && allowed.includes(out.id)))
    throw forbidden(p.crmScope === 'own' ? 'Your role keeps its own CRM records only, so the owner stays you.' : 'Choose yourself or someone in your team as the owner.')
  return out
}

/* ---- the branch ---- */

/** The branch a user works in: their branch as a salesman, or the only one they have. */
async function homeBranch(tx: Tx, companyId: string, userId: string): Promise<string | null> {
  const r = (await tx.query<{ own: string | null; n: number; only: string | null }>(
    `SELECT (SELECT s.branch_id FROM salesman_profile s WHERE s.company_id=u.company_id AND s.user_id=u.id) AS own,
            (SELECT count(*)::int FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id) AS n,
            (SELECT min(b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id) AS only
       FROM app_user u WHERE u.company_id=$1 AND u.id=$2`, [companyId, userId])).rows[0]
  return r ? r.own ?? (r.n === 1 ? r.only : null) : null
}
/**
 * The branch a record belongs to. Given: checked, and it must be one of this person's. Left out: the store's, what the
 * record had, the owner's branch, then the one this person works in. null (no branch) shows it to every branch, so only
 * someone with every branch may choose it.
 */
export async function branchFor(tx: Tx, p: Principal, b: { branchId?: string | null; whBranch?: string | null; ownerId?: string | null }, cur?: { branchId: string | null }): Promise<string | null> {
  if (b.branchId) {
    if (cur?.branchId === b.branchId) return b.branchId
    if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw badRequest('Choose one of the branches.')
    requireBranch(p, b.branchId)
    return b.branchId
  }
  if (b.branchId === null && p.branches === 'all') return null
  if (b.whBranch) return b.whBranch
  if (cur) return cur.branchId
  const ok = (x: string | null | undefined) => (x && canBranch(p, x) ? x : null)
  const owner = b.ownerId ? ok(await homeBranch(tx, p.companyId, b.ownerId)) : null
  if (owner) return owner
  if (p.branches !== 'all' && p.branches.length === 1) return p.branches[0]!
  const r = (await tx.query<{ last: string | null; only: string | null }>(
    `SELECT (SELECT u.last_branch FROM app_user u WHERE u.company_id=$1 AND u.id=$2) AS last,
            (SELECT CASE WHEN count(*) = 1 THEN min(b.id) END FROM branch b WHERE b.company_id=$1) AS only`, [p.companyId, p.userId])).rows[0]
  return (r?.last !== 'all' && ok(r?.last)) || ok(r?.only) || null
}
export async function branchOfStore(tx: Tx, companyId: string, wh: string | null | undefined): Promise<string | null> {
  if (!wh) return null
  return (await tx.query<{ b: string }>('SELECT branch_id AS b FROM warehouse WHERE company_id=$1 AND id=$2', [companyId, wh])).rows[0]?.b ?? null
}

/* ---- the stages of a deal ---- */

export interface Stage { key: string; label: string; probability: number; committed: boolean; active: boolean }
/** The stages every company starts with (the ones there always were); Won and Lost are added to any company's own. */
export const DEFAULT_STAGES: Stage[] = [
  { key: 'Lead', label: 'Lead', probability: 10, committed: false, active: true }, { key: 'Qualified', label: 'Qualified', probability: 25, committed: false, active: true },
  { key: 'Proposal', label: 'Proposal', probability: 50, committed: false, active: true }, { key: 'Negotiation', label: 'Negotiation', probability: 75, committed: true, active: true },
]
/** The company's open stages in order, the ones no longer used last. */
export async function stagesOf(tx: Tx, companyId: string): Promise<Stage[]> {
  const r = (await tx.query<Stage>('SELECT key, label, probability, committed, active FROM crm_stage WHERE company_id=$1 ORDER BY active DESC, position, key', [companyId])).rows
  return r.length ? r : DEFAULT_STAGES
}
/** The company's own CRM limits, or the defaults. */
export async function crmLimits(tx: Tx, companyId: string): Promise<{ inactiveDays: number; escalateDays: number }> {
  return (await tx.query<{ inactiveDays: number; escalateDays: number }>('SELECT inactive_days AS "inactiveDays", escalate_days AS "escalateDays" FROM crm_setting WHERE company_id=$1', [companyId])).rows[0] ?? { inactiveDays: 14, escalateDays: 2 }
}
/** What may come of an activity, and the follow-up it books: its type (null: none), after how many days, and what it says. */
export interface Outcome { id: string; label: string; next: 'Task' | 'Call' | 'Meeting' | 'Visit' | 'Email' | null; days: number; subject: string; active: boolean }
// the screens' own copy, for the demo, is in src/lib/outcomes.ts
export const DEFAULT_OUTCOMES: Outcome[] = [
  { id: 'interested', label: 'Interested', next: 'Call', days: 3, subject: 'Follow up', active: true },
  { id: 'wants-quote', label: 'Asked for a quotation', next: 'Task', days: 1, subject: 'Send the quotation', active: true },
  { id: 'no-answer', label: 'No answer', next: 'Call', days: 1, subject: 'Call again', active: true },
  { id: 'later', label: 'Asked to call back later', next: 'Call', days: 7, subject: 'Call back', active: true },
  { id: 'not-interested', label: 'Not interested', next: null, days: 0, subject: '', active: true },
]
export const outcomesOf = async (tx: Tx, companyId: string): Promise<Outcome[]> =>
  (await tx.query<{ o: Outcome[] | null }>('SELECT outcomes AS o FROM crm_setting WHERE company_id=$1', [companyId])).rows[0]?.o ?? DEFAULT_OUTCOMES
/** A stage a deal may move to: one of the company's own in use, Won or Lost. */
export async function requireStage(tx: Tx, companyId: string, key: string): Promise<{ first: boolean }> {
  if (key === 'Won' || key === 'Lost') return { first: false }
  const open = (await stagesOf(tx, companyId)).filter(s => s.active)
  if (!open.some(s => s.key === key)) throw badRequest('Choose one of the stages of your pipeline.')
  return { first: open[0]!.key === key }
}
