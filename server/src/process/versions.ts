import { createHash } from 'node:crypto'
import { ZodError } from 'zod'
import type { Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, conflict, HttpError, notFound, permsCan, type Perms } from '../access.js'
import { applyOverride, canonical, defaultDef, FLOWS, parseOverride, testsOf, type Automation, type FieldId, type Flow, type Override } from './model.js'
import { forget } from './engine.js'
import { dubai } from './calendar.js'

/* Workflow Studio: the setup versions themselves. Checking a draft, publishing it now, and publishing it at a set time. */

export interface TplRow { id: string; flow: Flow; scope_kind: 'company' | 'branch' | 'department'; branch_id: string | null; department: string | null }
export interface VerRow { id: string; template_id: string; version_no: number; status: string; definition: Override; note: string; created_by: string | null; created_at: Date; published_by: string | null; published_at: Date | null; publish_at: Date | null; publish_by: string | null; publish_problem: string }

export async function loadTemplate(tx: Tx, companyId: string, id: string, lock = false) {
  const t = (await tx.query<TplRow>(`SELECT id, flow, scope_kind, branch_id, department FROM process_template WHERE company_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [companyId, id])).rows[0]
  if (!t) throw notFound('Template')
  return t
}

/** Every company has its company-level template per flow; one created after the migration gets them on first read. */
export async function ensureTemplates(tx: Tx, companyId: string) {
  const have = new Set((await tx.query<{ flow: string }>(`SELECT flow FROM process_template WHERE company_id=$1 AND scope_kind='company'`, [companyId])).rows.map(r => r.flow))
  for (const flow of FLOWS) {
    if (have.has(flow)) continue
    await tx.query(`INSERT INTO process_template (company_id, id, flow, scope_kind) VALUES ($1,$2,$3,'company') ON CONFLICT DO NOTHING`, [companyId, `pt-${flow}`, flow])
    await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, note, published_at) VALUES ($1,$2,$3,1,'published','{}'::jsonb,'Default: the flows as they worked before Process Setup', now()) ON CONFLICT DO NOTHING`,
      [companyId, `pv-${flow}-1`, `pt-${flow}`])
  }
}

/** Check that every role, user, branch and category a definition names exists in this company. */
export async function checkRefs(tx: Tx, companyId: string, flow: Flow, o: Override) {
  const roles = new Set((await tx.query<{ id: string }>('SELECT id FROM role WHERE company_id=$1', [companyId])).rows.map(r => r.id))
  const users = new Set((await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND active', [companyId])).rows.map(r => r.id))
  const branches = new Set((await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [companyId])).rows.map(r => r.id))
  const groups = new Set((await tx.query<{ id: string }>('SELECT id FROM approver_group WHERE company_id=$1 AND active', [companyId])).rows.map(r => r.id))
  const bad = (m: string): never => { throw badRequest(m) }
  const known: Partial<Record<FieldId, { table: string; what: string }>> = { warehouse: { table: 'warehouse', what: 'warehouses' }, party: { table: 'party', what: 'customers or suppliers' }, partyGroup: { table: 'customer_group', what: 'customer groups' } }
  for (const r of o.approvals ?? []) {
    for (const t of testsOf(r.when)) {
      const ids = [...new Set(t.values ?? [])]
      if (t.field === 'branch' && ids.some(x => !branches.has(x))) bad(`${r.name}: one of the branches does not exist.`)
      if (t.field === 'makerRole' && ids.some(x => !roles.has(x))) bad(`${r.name}: one of the roles does not exist.`)
      const k = known[t.field]
      if (k && ids.length && (await tx.query(`SELECT 1 FROM ${k.table} WHERE company_id=$1 AND id = ANY($2)`, [companyId, ids])).rowCount !== ids.length) bad(`${r.name}: one of the ${k.what} does not exist.`)
    }
    r.levels.forEach((l, i) => {
      for (const x of l.roles) if (!roles.has(x)) bad(`${r.name}, level ${i + 1}: the role ${x} does not exist.`)
      for (const x of l.users) if (!users.has(x)) bad(`${r.name}, level ${i + 1}: one of the approvers is not an active user.`)
      for (const x of l.groups ?? []) if (!groups.has(x)) bad(`${r.name}, level ${i + 1}: one of the approver groups does not exist or is switched off.`)
      if (l.escalateToRole && !roles.has(l.escalateToRole)) bad(`${r.name}, level ${i + 1}: the escalation role does not exist.`)
      if (l.escalateToUser && !users.has(l.escalateToUser)) bad(`${r.name}, level ${i + 1}: the escalation user is not an active user.`)
    })
    for (const b of r.conditions.branchIds ?? []) if (!branches.has(b)) bad(`${r.name}: one of the branches does not exist.`)
  }
  for (const a of o.automations ?? []) {
    const what = `“${a.title}”`
    if (a.roles.some(x => !roles.has(x))) bad(`${what}: one of the roles does not exist.`)
    if (a.users.some(x => !users.has(x))) bad(`${what}: one of the people is not an active user.`)
    if (a.groups.some(x => !groups.has(x))) bad(`${what}: one of the approver groups does not exist or is switched off.`)
    if (a.branchIds?.some(x => !branches.has(x))) bad(`${what}: one of the branches does not exist.`)
    if (a.link && !(await tx.query('SELECT 1 FROM outside_link WHERE company_id=$1 AND id=$2', [companyId, a.link])).rowCount) bad(`${what}: the outside system it sends to is no longer there.`)
    const ids = [...new Set(a.partyIds ?? [])]
    if (ids.length && (await tx.query('SELECT 1 FROM party WHERE company_id=$1 AND id = ANY($2)', [companyId, ids])).rowCount !== ids.length) bad(`${what}: one of the customers or suppliers does not exist.`)
  }
  for (const s of o.skips ?? []) for (const b of s.conditions.branchIds ?? []) if (!branches.has(b)) bad('An allowed skip names a branch that does not exist.')
  for (const n of o.notifications ?? []) {
    for (const x of n.roles) if (!roles.has(x)) bad(`A notification names the role ${x}, which does not exist.`)
    for (const x of n.users) if (!users.has(x)) bad('A notification names someone who is not an active user.')
  }
  // a mandatory quotation with quotations switched off would stop every sale
  const eff = applyOverride(defaultDef(flow), o)
  void eff
}

export function parseDef(flow: Flow, raw: unknown): Override {
  try { return parseOverride(flow, raw) } catch (e) {
    if (e instanceof ZodError) throw badRequest(e.issues.map(i => i.message).join(' '))
    throw badRequest((e as Error).message)
  }
}

/**
 * What a setup holds now, as a short mark: its draft, or what is live when nobody has a draft. The screen sends the mark of what
 * it opened, so that a save over someone else's changes is stopped instead of losing them (test report 23 Dec, VER-11).
 */
export const draftRev = (vers: Pick<VerRow, 'status' | 'definition'>[]) => {
  const v = vers.find(x => x.status === 'draft') ?? vers.find(x => x.status === 'published')
  return createHash('sha256').update(canonical(v?.definition ?? {})).digest('hex').slice(0, 16)
}
/** Refuse when the setup is no longer what the person had open. Without a mark nothing is compared. The caller holds the lock. */
export async function requireSame(tx: Tx, p: { companyId: string; userId: string }, templateId: string, rev: string | undefined) {
  if (rev === undefined) return
  const rows = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status IN ('draft','published')`, [p.companyId, templateId])).rows
  if (draftRev(rows) === rev) return
  const v = rows.find(x => x.status === 'draft') ?? rows.find(x => x.status === 'published'), by = v?.status === 'draft' ? v.created_by : v?.published_by
  const who = !by ? 'Someone' : by === p.userId ? 'You' : (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, by])).rows[0]?.name ?? 'Someone'
  throw new HttpError(409, `${who} changed this setup${who === 'You' ? ' in another window' : ''} after it was opened here. Nothing was saved.`, 'setup_changed')
}

/** What a draft that waits for its time says when someone tries to change it. */
export const heldBySchedule = (at: Date) => `This draft is set to publish on ${dubai(at)} (UAE time). Cancel that first, then change it.`

/** Make the draft the live version. The caller holds the template's lock and has checked who may do this. */
export async function publishDraft(tx: Tx, companyId: string, t: TplRow, draft: VerRow, who: { userId: string; roleId?: string }, note: string, ip?: string, setFor?: Date) {
  const def = parseDef(t.flow, draft.definition)
  await checkRefs(tx, companyId, t.flow, def)
  requireNoDeptActions(t, def)
  const live = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='published'`, [companyId, t.id])).rows[0]
  if (live) await tx.query(`UPDATE process_version SET status='retired' WHERE company_id=$1 AND id=$2`, [companyId, live.id])
  await tx.query(`UPDATE process_version SET status='published', note=$3, published_by=$4, published_at=now(), publish_at=NULL, publish_by=NULL, publish_problem='' WHERE company_id=$1 AND id=$2`, [companyId, draft.id, note, who.userId])
  await audit(tx, { companyId, ...who } as { companyId: string; userId: string }, 'publish', 'process_version', draft.id, live ? { version: live.version_no, definition: live.definition } : null,
    { version: draft.version_no, flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, note, ...(setFor ? { setFor: setFor.toISOString() } : {}), definition: def }, ip)
  await startActions(tx, companyId, t.id, def.automations ?? [])
  forget(tx, companyId)
  return { versionNo: draft.version_no }
}

/** A document belongs to a branch, whoever made it, so what is done for it is set for the company or a branch. */
export const requireNoDeptActions = (t: Pick<TplRow, 'scope_kind'>, def: Override) => { if (t.scope_kind === 'department' && def.automations) throw badRequest('Tasks and drafts made by PROfixs are set for the company or a branch, not for a department.') }
/** From when each action counts: the moment it was first published this way. What happened before is left alone. */
export async function startActions(tx: Tx, companyId: string, templateId: string, list: Automation[]) {
  const on = list.filter(a => a.active)
  await tx.query('DELETE FROM workflow_action WHERE company_id=$1 AND template_id=$2 AND NOT (action_id = ANY($3))', [companyId, templateId, on.map(a => a.id)])
  for (const a of on) await tx.query(`INSERT INTO workflow_action (company_id, template_id, action_id, trigger_id, days) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (company_id, template_id, action_id) DO UPDATE SET trigger_id=EXCLUDED.trigger_id, days=EXCLUDED.days, since=now() WHERE workflow_action.trigger_id <> EXCLUDED.trigger_id OR workflow_action.days <> EXCLUDED.days`, [companyId, templateId, a.id, a.on, a.days])
}

const DAY = 86_400_000

/**
 * Publish every draft of a company whose time has come. The person who set the time must still be allowed to publish, and
 * the setup must still pass every check; if not, nothing changes, the draft stays, and that person is told why. A time that
 * passed more than a day ago (a backup put back, a long stop) is not used: someone looks at the draft first.
 */
export async function publishDue(tx: Tx, companyId: string, now = new Date()) {
  const due = (await tx.query<{ id: string; template_id: string }>(`SELECT id, template_id FROM process_version WHERE company_id=$1 AND status='draft' AND publish_at <= $2 ORDER BY publish_at, id`, [companyId, now])).rows
  let published = 0
  for (const x of due) {
    const t = await loadTemplate(tx, companyId, x.template_id, true)
    // read again now that the template is locked: another server, or its owner, may have been first
    const draft = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND id=$2 AND status='draft' AND publish_at <= $3`, [companyId, x.id, now])).rows[0]
    if (!draft?.publish_at || !draft.publish_by) continue
    const at = draft.publish_at, by = draft.publish_by, name = `${{ sales: 'Sales', purchase: 'Purchase', transfer: 'Stock transfer', books: 'Accounts, stock and staff entries', masters: 'Customers, suppliers and items', crm: 'CRM' }[t.flow]} workflow, version ${draft.version_no}`
    const tell = (title: string, body: string) => tx.query(`INSERT INTO notification (company_id, user_id, event, title, body) VALUES ($1,$2,'setup.scheduled',$3,$4)`, [companyId, by, title, body])
    await tx.query('SAVEPOINT due')
    try {
      const u = (await tx.query<{ active: boolean; role_id: string; perms: Perms }>('SELECT u.active, u.role_id, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2', [companyId, by])).rows[0]
      if (!u?.active || !permsCan(u.perms, 'settings', 'create')) throw conflict('The person who set the time may no longer change the setup.')
      if (now.getTime() - at.getTime() > DAY) throw conflict('The time passed more than a day ago. Check the draft and publish it again.')
      await publishDraft(tx, companyId, t, draft, { userId: by, roleId: u.role_id }, draft.note, undefined, at)
      await tell(`${name} is live`, `Published on ${dubai(now)}, as you set. Documents started from now on follow it.`)
      await tx.query('RELEASE SAVEPOINT due')
      published++
    } catch (e) {
      await tx.query('ROLLBACK TO SAVEPOINT due')
      if (!(e instanceof HttpError)) throw e
      await tx.query(`UPDATE process_version SET publish_at=NULL, publish_by=NULL, publish_problem=$3 WHERE company_id=$1 AND id=$2`, [companyId, draft.id, e.message])
      await audit(tx, { companyId, userId: null }, 'publish_failed', 'process_version', draft.id, null, { version: draft.version_no, setFor: at.toISOString(), why: e.message })
      await tell(`${name} was not published`, `It was set for ${dubai(at)}. ${e.message} The live version has not changed.`)
    }
  }
  return published
}
