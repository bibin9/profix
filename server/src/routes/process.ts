import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, seesStockCost, forbidden, notFound, badRequest, conflict, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { CRM_POSITIONS, SALE_ORDERS, BUY_ORDERS, CATALOG, canonical, EVENTS, FLOWS, GATES, DOC_TYPES, STAFF_DOCS, WHOLE_COMPANY, MASTERS, MASTER_WHAT, TRIGGERS, isMaster, defaultDef, applyOverride, FIELDS, POSITIONS, testsOf, type ApprovalRule, type FieldId, type Flow, type Override, type DocType } from '../process/model.js'
import * as proc from '../process/engine.js'
import { checkRefs, draftRev, heldBySchedule, loadTemplate, parseDef, publishDraft, publishDue, requireNoDeptActions, requireSame, startActions, type TplRow, type VerRow } from '../process/versions.js'
import { changeAct, changeOn } from '../process/masters.js'
import { BOXES, masterTask, MODULE_TASKS, taskDetail, tasks } from '../process/tasks.js'
import { calendarFor, dubai, HoursZ, USUAL_HOURS, type Hours } from '../process/calendar.js'
import { SAVED_DOCS, walk } from '../process/walk.js'
import { PROGRESS_TYPES, progress } from '../process/progress.js'
import { times } from '../process/times.js'
import { finish, retry, runs, todos } from '../process/actions.js'
import { links, removeLink, saveLink, testLink } from '../process/links.js'
import { exportVersion, readFile } from '../process/transfer.js'
import { suggest } from '../process/suggest.js'
import { aiErrorText, aiSettings, monthUsage, openKey } from '../ask.js'
import { mailSettings, mailReady } from '../mail.js'
import { D } from '../money.js'

/* Process Setup on the server: the setup screen's API (templates, drafts, versions, the test panel), approvals
   (send, approve, reject, send back, delegates) and the notification inbox. */

const canView = (p: Principal) => can(p, 'settings', 'view') || can(p, 'finance', 'view')
const canEdit = (p: Principal) => can(p, 'settings', 'create')
const requireEdit = (p: Principal) => { if (!canEdit(p)) throw forbidden('Only an administrator can change the Workflow Studio setup.') }

/** The mark of the setup as this person's screen opened it (see draftRev). */
const RevZ = z.string().max(64).optional()

/** A saved document to test with, by its number, and what the rules would look at on it. Only one this person may open. */
async function savedDoc(tx: Tx, p: Principal, flow: Flow, docNo: string) {
  const module = ({ sales: 'sales', purchase: 'procurement', transfer: 'inventory', books: 'finance', masters: 'finance', crm: 'crm' } as const)[flow]
  if (can(p, module, 'view') || can(p, 'finance', 'view')) for (const type of SAVED_DOCS[flow] ?? []) {
    const kind = type === 'sales_return' ? ` AND kind='sales'` : type === 'purchase_return' ? ` AND kind='purchase'` : ''
    const id = (await tx.query<{ id: string }>(`SELECT id FROM ${GATES[type].table} WHERE company_id=$1 AND lower(doc_no)=lower($2)${kind} LIMIT 1`, [p.companyId, docNo])).rows[0]?.id
    const d = id ? (await proc.docRows(tx, p.companyId, type, [id])).get(id) : undefined
    if (!d || !canBranch(p, d.branchId)) continue
    const facts = await proc.factsOf(tx, p.companyId, type, d, true, new Set(FIELDS.map(f => f.id)))
    return { type, d, facts, department: d.createdBy ? (await tx.query<{ department: string }>('SELECT department FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, d.createdBy])).rows[0]?.department || null : null }
  }
  throw notFound(`Document ${docNo}`)
}

/** Working hours and holidays as the screen shows and saves them; the usual hours, switched off, until they are set. */
async function calendarSetup(tx: Tx, companyId: string) {
  const rows = (await tx.query<{ branch_id: string; active: boolean; hours: Hours; version: number }>('SELECT branch_id, active, hours, version FROM work_calendar WHERE company_id=$1 ORDER BY branch_id', [companyId])).rows
  const own = rows.find(r => !r.branch_id)
  const holidays = (await tx.query<{ id: string; name: string; from: string; to: string; branchId: string | null }>(`SELECT id, name, from_date::text AS "from", to_date::text AS "to", branch_id AS "branchId" FROM work_holiday WHERE company_id=$1 ORDER BY from_date, name, id`, [companyId])).rows
  return { active: own?.active ?? false, hours: own?.hours ?? USUAL_HOURS, version: own?.version ?? 0, branches: rows.filter(r => r.branch_id).map(r => ({ branchId: r.branch_id, hours: r.hours })), holidays }
}

/** Every company has its company-level template per flow; one created after the migration gets them on first read. */
async function ensureTemplates(tx: Tx, companyId: string) {
  const have = new Set((await tx.query<{ flow: string }>(`SELECT flow FROM process_template WHERE company_id=$1 AND scope_kind='company'`, [companyId])).rows.map(r => r.flow))
  for (const flow of FLOWS) {
    if (have.has(flow)) continue
    await tx.query(`INSERT INTO process_template (company_id, id, flow, scope_kind) VALUES ($1,$2,$3,'company') ON CONFLICT DO NOTHING`, [companyId, `pt-${flow}`, flow])
    await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, note, published_at) VALUES ($1,$2,$3,1,'published','{}'::jsonb,'Default: the flows as they worked before Process Setup', now()) ON CONFLICT DO NOTHING`,
      [companyId, `pv-${flow}-1`, `pt-${flow}`])
  }
}

export async function processRoutes(app: FastifyInstance) {
  const db = app.db

  /* ============================== the setup screen ============================== */
  app.get('/process/setup', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot open Workflow Studio.')
    return withCompany(db, p.companyId, async tx => {
      await ensureTemplates(tx, p.companyId)
      await publishDue(tx, p.companyId)
      const tpls = (await tx.query<TplRow>('SELECT id, flow, scope_kind, branch_id, department FROM process_template WHERE company_id=$1 ORDER BY flow, scope_kind, branch_id, department', [p.companyId])).rows
      const vers = (await tx.query<VerRow>('SELECT id, template_id, version_no, status, definition, note, created_by, created_at, published_by, published_at, publish_at, publish_by, publish_problem FROM process_version WHERE company_id=$1 ORDER BY version_no DESC', [p.companyId])).rows
      const users = (await tx.query<{ id: string; name: string; role_id: string; department: string; active: boolean; manager_user_id: string | null }>('SELECT id, name, role_id, department, active, manager_user_id FROM app_user WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
      const uname = (id: string | null) => users.find(u => u.id === id)?.name ?? null
      const roles = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM role WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
      const branches = (await tx.query<{ id: string; name: string; code: string; managerId: string | null }>('SELECT id, name, code, manager_user_id AS "managerId" FROM branch WHERE company_id=$1 AND active ORDER BY name', [p.companyId])).rows
      const departments = [...new Set([
        ...users.map(u => u.department),
        ...(await tx.query<{ department: string }>(`SELECT DISTINCT department FROM employee WHERE company_id=$1 AND status='Active'`, [p.companyId])).rows.map(r => r.department),
        ...tpls.map(t => t.department ?? ''),
        ...(await tx.query<{ department: string }>('SELECT department FROM department_head WHERE company_id=$1', [p.companyId])).rows.map(r => r.department),
      ].filter(Boolean))].sort()
      const categories = (await tx.query<{ category: string }>(`SELECT DISTINCT category FROM item WHERE company_id=$1 AND category <> '' ORDER BY 1`, [p.companyId])).rows.map(r => r.category)
      const heads = (await tx.query<{ department: string; userId: string }>('SELECT department, user_id AS "userId" FROM department_head WHERE company_id=$1 ORDER BY department', [p.companyId])).rows
      const groups = (await tx.query<{ id: string; name: string; active: boolean; members: string[] }>(
        `SELECT g.id, g.name, g.active, COALESCE((SELECT array_agg(m.user_id) FROM approver_group_member m WHERE m.company_id=g.company_id AND m.group_id=g.id), '{}') AS members FROM approver_group g WHERE g.company_id=$1 ORDER BY g.name`, [p.companyId])).rows
      const calendar = await calendarSetup(tx, p.companyId)
      const warehouses = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM warehouse WHERE company_id=$1 AND active ORDER BY name', [p.companyId])).rows
      const partyGroups = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM customer_group WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
      const currencies = [...new Set(['AED', ...(await tx.query<{ c: string }>(`SELECT DISTINCT currency AS c FROM party WHERE company_id=$1 AND currency <> ''`, [p.companyId])).rows.map(x => x.c)])].sort()
      // customers and suppliers a rule already names, so the screen can show their names
      const named = [...new Set(vers.flatMap(v => (v.definition?.approvals ?? []).flatMap(a => testsOf(a.when).filter(t => t.field === 'party').flatMap(t => t.values ?? [])).concat((v.definition?.automations ?? []).flatMap(a => a.partyIds ?? []))))]
      const parties = named.length ? (await tx.query<{ id: string; name: string }>('SELECT id, name FROM party WHERE company_id=$1 AND id = ANY($2)', [p.companyId, named])).rows : []
      const ver = (v: VerRow | undefined) => v ? { id: v.id, versionNo: v.version_no, status: v.status, definition: v.definition, note: v.note, createdBy: uname(v.created_by), createdAt: v.created_at.toISOString(), publishedBy: uname(v.published_by), publishedAt: v.published_at?.toISOString() ?? null, publishAt: v.publish_at?.toISOString() ?? null, publishFor: uname(v.publish_by), problem: v.publish_problem } : null
      return {
        canEdit: canEdit(p),
        catalog: { flows: FLOWS.map(f => ({ id: f, label: CATALOG[f].label, steps: CATALOG[f].steps.map(s => ({ ...s, gate: s.gate ? { docType: s.gate, ...GATES[s.gate] } : null })), rules: CATALOG[f].rules, defaults: defaultDef(f) })), events: EVENTS, fields: FIELDS, positions: POSITIONS, crmPositions: CRM_POSITIONS, saleOrders: SALE_ORDERS, buyOrders: BUY_ORDERS, masterWhat: MASTER_WHAT, triggers: TRIGGERS },
        links: await links(tx, p.companyId),
        roles, branches, heads, groups, calendar, warehouses, partyGroups, currencies, parties, mailReady: mailReady(await mailSettings(tx, p.companyId)), departments, categories,
        users: users.filter(u => u.active).map(u => ({ id: u.id, name: u.name, roleId: u.role_id, department: u.department, managerId: u.manager_user_id })),
        templates: tpls.map(t => {
          const mine = vers.filter(v => v.template_id === t.id)
          return { id: t.id, flow: t.flow, scopeKind: t.scope_kind, branchId: t.branch_id, department: t.department,
            live: ver(mine.find(v => v.status === 'published')), draft: ver(mine.find(v => v.status === 'draft')),
            rev: draftRev(mine), versions: mine.map(v => ({ id: v.id, versionNo: v.version_no, status: v.status, note: v.note, publishedBy: uname(v.published_by), publishedAt: v.published_at?.toISOString() ?? null, createdBy: uname(v.created_by), createdAt: v.created_at.toISOString() })) }
        }),
      }
    })
  })

  /**
   * Who fills the positions a rule can ask for: each branch's manager, each department's head, and each person's
   * department and reporting manager. Used from the next approval on; approvals already waiting follow it too.
   */
  app.put('/process/people', async req => {
    const p = me(req)
    requireEdit(p)
    const uid = z.string().min(1).nullable()
    const b = z.object({
      branches: z.array(z.object({ id: z.string().min(1), managerId: uid })).max(500).default([]),
      heads: z.array(z.object({ department: z.string().trim().min(1).max(80), userId: uid })).max(200).default([]),
      users: z.array(z.object({ id: z.string().min(1), department: z.string().trim().max(80), managerId: uid })).max(2000).default([]),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const users = new Map((await tx.query<{ id: string; name: string; active: boolean; department: string; manager_user_id: string | null }>('SELECT id, name, active, department, manager_user_id FROM app_user WHERE company_id=$1 FOR UPDATE', [p.companyId])).rows.map(u => [u.id, u]))
      const check = (id: string | null) => { if (id && !users.get(id)?.active) throw badRequest('Choose an active user.') }
      const before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
      for (const x of b.branches) {
        check(x.managerId)
        const cur = (await tx.query<{ name: string; m: string | null }>('SELECT name, manager_user_id AS m FROM branch WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, x.id])).rows[0]
        if (!cur) throw notFound('Branch')
        if (cur.m === x.managerId) continue
        await tx.query('UPDATE branch SET manager_user_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, x.id, x.managerId])
        before[`Branch manager, ${cur.name}`] = users.get(cur.m ?? '')?.name ?? null; after[`Branch manager, ${cur.name}`] = users.get(x.managerId ?? '')?.name ?? null
      }
      for (const x of b.heads) {
        check(x.userId)
        const cur = (await tx.query<{ user_id: string }>('SELECT user_id FROM department_head WHERE company_id=$1 AND lower(department)=lower($2)', [p.companyId, x.department])).rows[0]?.user_id ?? null
        if (cur === x.userId) continue
        await tx.query('DELETE FROM department_head WHERE company_id=$1 AND lower(department)=lower($2)', [p.companyId, x.department])
        if (x.userId) await tx.query('INSERT INTO department_head (company_id, department, user_id, updated_by) VALUES ($1,$2,$3,$4)', [p.companyId, x.department, x.userId, p.userId])
        before[`Head of ${x.department}`] = users.get(cur ?? '')?.name ?? null; after[`Head of ${x.department}`] = users.get(x.userId ?? '')?.name ?? null
      }
      for (const x of b.users) {
        check(x.managerId)
        const cur = users.get(x.id)
        if (!cur) throw notFound('User')
        if (x.managerId === x.id) throw badRequest(`${cur.name} cannot report to themselves.`)
        if (cur.department === x.department && cur.manager_user_id === x.managerId) continue
        await tx.query('UPDATE app_user SET department=$3, manager_user_id=$4 WHERE company_id=$1 AND id=$2', [p.companyId, x.id, x.department, x.managerId])
        before[cur.name] = { department: cur.department, reportsTo: users.get(cur.manager_user_id ?? '')?.name ?? null }; after[cur.name] = { department: x.department, reportsTo: users.get(x.managerId ?? '')?.name ?? null }
      }
      if (Object.keys(after).length) await audit(tx, p, 'update', 'approver_setup', 'people', before, after, req.ip)
      return { ok: true, changed: Object.keys(after).length }
    })
  })

  /**
   * Working hours and holidays: saved whole, as the panel shows them. They count from now on for every approval that waits,
   * those already waiting too; an approval that has escalated stays escalated.
   */
  app.put('/process/calendar', async req => {
    const p = me(req)
    requireEdit(p)
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date of every holiday.').refine(d => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, 'That date does not exist.')
    const read = z.object({
      active: z.boolean(), hours: HoursZ, version: z.number().int().min(0),
      branches: z.array(z.object({ branchId: z.string().min(1), hours: HoursZ }).strict()).max(500).default([]),
      holidays: z.array(z.object({ id: z.string().min(1).max(80).optional(), name: z.string().trim().min(1, 'Give every holiday a name.').max(80), from: day, to: day, branchId: z.string().min(1).nullable().default(null) }).strict()).max(500).default([]),
    }).strict().safeParse(req.body)
    if (!read.success) throw badRequest([...new Set(read.error.issues.map(i => i.message))].join(' '))
    const b = read.data
    for (const h of b.holidays) {
      if (h.to < h.from) throw badRequest(`${h.name}: the holiday ends before it starts.`)
      if (Date.parse(h.to) - Date.parse(h.from) > 60 * 86_400_000) throw badRequest(`${h.name}: a holiday can be at most 60 days long.`)
    }
    if (new Set(b.branches.map(x => x.branchId)).size !== b.branches.length) throw badRequest('A branch is listed twice.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM company WHERE id=$1 FOR UPDATE', [p.companyId])
      const old = await calendarSetup(tx, p.companyId)
      if (old.version !== b.version) throw conflict('Someone else has changed the working hours. Close this panel and open it again.')
      const names = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [p.companyId])).rows.map(x => [x.id, x.name]))
      for (const id of [...b.branches.map(x => x.branchId), ...b.holidays.flatMap(h => h.branchId ?? [])]) if (!names.has(id)) throw notFound('Branch')
      await tx.query('DELETE FROM work_calendar WHERE company_id=$1', [p.companyId])
      for (const x of [{ branchId: '', hours: b.hours }, ...b.branches]) await tx.query('INSERT INTO work_calendar (company_id, branch_id, active, hours, version, updated_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, x.branchId, b.active, JSON.stringify(x.hours), old.version + 1, p.userId])
      await tx.query('DELETE FROM work_holiday WHERE company_id=$1', [p.companyId])
      const known = new Set(old.holidays.map(h => h.id)), used = new Set<string>()
      for (const h of b.holidays) {
        const id = h.id && known.has(h.id) && !used.has(h.id) ? h.id : randomUUID()
        used.add(id)
        await tx.query('INSERT INTO work_holiday (company_id, id, name, from_date, to_date, branch_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, h.name, h.from, h.to, h.branchId, p.userId])
      }
      const now = await calendarSetup(tx, p.companyId)
      const words = (c: typeof now) => ({ counted: c.active, hours: c.hours, branches: Object.fromEntries(c.branches.map(x => [names.get(x.branchId) ?? x.branchId, x.hours])), holidays: c.holidays.map(h => `${h.name}: ${h.from}${h.to === h.from ? '' : ` to ${h.to}`}${h.branchId ? ` (${names.get(h.branchId)})` : ''}`) })
      await audit(tx, p, 'update', 'approver_setup', 'calendar', words(old), words(now), req.ip)
      return now
    })
  })

  /** Add or change an approver group. A group that a live rule uses cannot be switched off or left empty. */
  app.put('/process/groups', async req => {
    const p = me(req)
    requireEdit(p)
    const b = z.object({ id: z.string().min(1).optional(), name: z.string().trim().min(1, 'Give the group a name.').max(60), members: z.array(z.string().min(1)).min(1, 'Choose at least one person.').max(100), active: z.boolean().default(true),
      /** the group as the person opened it, so that a change made since is not lost */ was: z.object({ name: z.string(), active: z.boolean(), members: z.array(z.string()).max(200) }).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const members = [...new Set(b.members)]
      if ((await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND id = ANY($2) AND active', [p.companyId, members])).rowCount !== members.length) throw badRequest('Choose active users only.')
      if ((await tx.query('SELECT 1 FROM approver_group WHERE company_id=$1 AND lower(name)=lower($2) AND id <> $3', [p.companyId, b.name, b.id ?? ''])).rowCount) throw conflict('Another group already has this name.')
      const id = b.id ?? randomUUID()
      let old: object | null = null
      if (b.id) {
        const g = (await tx.query<{ name: string; active: boolean }>('SELECT name, active FROM approver_group WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
        if (!g) throw notFound('Group')
        if (!b.active) {
          const used = (await tx.query<{ definition: Override }>(`SELECT definition FROM process_version WHERE company_id=$1 AND status IN ('published','draft')`, [p.companyId])).rows.flatMap(v => v.definition?.approvals ?? []).find(r => r.levels.some(l => l.groups?.includes(id)))
          if (used) throw conflict(`The rule “${used.name}” uses this group. Change the rule first.`)
        }
const now = { ...g, members: (await tx.query<{ user_id: string }>('SELECT user_id FROM approver_group_member WHERE company_id=$1 AND group_id=$2', [p.companyId, id])).rows.map(x => x.user_id) }
        old = now
        if (b.was && canonical({ ...b.was, members: [...b.was.members].sort() }) !== canonical({ ...now, members: [...now.members].sort() })) throw conflict('Someone else has changed this group since you opened it. Close it and open it again.')
        await tx.query('UPDATE approver_group SET name=$3, active=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, b.active])
        await tx.query('DELETE FROM approver_group_member WHERE company_id=$1 AND group_id=$2', [p.companyId, id])
      } else await tx.query('INSERT INTO approver_group (company_id, id, name, active, created_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, b.name, b.active, p.userId])
      await tx.query('INSERT INTO approver_group_member (company_id, group_id, user_id) SELECT $1, $2, unnest($3::text[])', [p.companyId, id, members])
      await audit(tx, p, b.id ? 'update' : 'create', 'approver_group', id, old, { name: b.name, active: b.active, members }, req.ip)
      return { id }
    })
  })

  /** A template for one branch or one department. It starts as an empty draft: nothing changes until it is published. */
  app.post('/process/templates', async req => {
    const p = me(req)
    requireEdit(p)
    const b = z.object({ flow: z.enum(FLOWS), scopeKind: z.enum(['branch', 'department']), branchId: z.string().min(1).optional(), department: z.string().trim().min(1).max(80).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.scopeKind === 'branch') {
        if (b.flow === 'masters') throw badRequest('Customers, suppliers and items are shared by every branch, so they have one setup for the whole company.')
        if (!b.branchId) throw badRequest('Choose the branch.')
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
      } else if (!b.department) throw badRequest('Choose or type the department.')
      const dup = await tx.query(`SELECT 1 FROM process_template WHERE company_id=$1 AND flow=$2 AND scope_kind=$3 AND COALESCE(branch_id,'')=$4 AND lower(COALESCE(department,''))=lower($5)`,
        [p.companyId, b.flow, b.scopeKind, b.scopeKind === 'branch' ? b.branchId : '', b.scopeKind === 'department' ? b.department : ''])
      if (dup.rowCount) throw conflict(`This ${b.scopeKind} already has its own ${CATALOG[b.flow].label.toLowerCase()} setup.`)
      const id = randomUUID()
      await tx.query('INSERT INTO process_template (company_id, id, flow, scope_kind, branch_id, department, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [p.companyId, id, b.flow, b.scopeKind, b.scopeKind === 'branch' ? b.branchId : null, b.scopeKind === 'department' ? b.department : null, p.userId])
      await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,1,'draft','{}'::jsonb,$4)`, [p.companyId, randomUUID(), id, p.userId])
      await audit(tx, p, 'create', 'process_template', id, null, { flow: b.flow, scope: b.scopeKind, branchId: b.branchId ?? null, department: b.department ?? null }, req.ip)
      return { id }
    })
  })

  /** Save the draft of a template (created from the live version the first time). Nothing applies until it is published. */
  app.put('/process/templates/:id/draft', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ definition: z.unknown(), rev: RevZ }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      const def = parseDef(t.flow, b.definition)
      // Workflow Studio 2A: a sale or purchase belongs to a branch, whoever enters it, so the order of its documents does too
      if (t.scope_kind === 'department' && (def.rules?.saleOrder || def.rules?.buyOrder)) throw badRequest('The order of documents is set for the company or a branch, not for a department.')
      requireNoDeptActions(t, def)
      await checkRefs(tx, p.companyId, t.flow, def)
      const draft = (await tx.query<{ id: string; publish_at: Date | null }>(`SELECT id, publish_at FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (draft?.publish_at) throw conflict(heldBySchedule(draft.publish_at))
      await requireSame(tx, p, id, b.rev)
      if (draft) await tx.query(`UPDATE process_version SET definition=$3, created_by=$4, created_at=now(), publish_problem='' WHERE company_id=$1 AND id=$2`, [p.companyId, draft.id, JSON.stringify(def), p.userId])
      else {
        const next = (await tx.query<{ n: number }>('SELECT COALESCE(max(version_no),0)+1 AS n FROM process_version WHERE company_id=$1 AND template_id=$2', [p.companyId, id])).rows[0]!.n
        await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,$4,'draft',$5,$6)`, [p.companyId, randomUUID(), id, next, JSON.stringify(def), p.userId])
      }
      return { ok: true, definition: def, rev: draftRev([{ status: 'draft', definition: def }]) }
    })
  })

  app.delete('/process/templates/:id/draft', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ rev: RevZ }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      await loadTemplate(tx, p.companyId, id, true)
      const held = (await tx.query<{ at: Date | null }>(`SELECT publish_at AS at FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]?.at
      if (held) throw conflict(heldBySchedule(held))
      await requireSame(tx, p, id, b.rev)
      const r = await tx.query(`DELETE FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])
      if (!r.rowCount) throw conflict('There is no draft to discard.')
      return { ok: true }
    })
  })

  /** Publish the draft: it applies to documents started from now on. Documents in progress keep the version they started with. */
  app.post('/process/templates/:id/publish', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ note: z.string().trim().min(3, 'Say in a few words what changed (at least 3 characters).').max(300), rev: RevZ }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      await requireSame(tx, p, id, b.rev)
      const draft = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (!draft) throw conflict('There is nothing to publish: no changes are waiting.')
      await publishDraft(tx, p.companyId, t, draft, p, b.note, req.ip)
      return { ok: true, versionNo: draft.version_no }
    })
  })

  /** Publish the draft at a set date and time instead of now. Until then the live version stays, and the draft is held as it is. */
  app.post('/process/templates/:id/schedule', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ note: z.string().trim().min(3, 'Say in a few words what changed (at least 3 characters).').max(300), at: z.iso.datetime({ offset: true, message: 'Give the date and the time.' }), rev: RevZ }).parse(req.body)
    const at = new Date(b.at)
    if (at.getTime() < Date.now() + 60_000) throw badRequest('Choose a time that is still to come.')
    if (at.getTime() > Date.now() + 366 * 86_400_000) throw badRequest('Choose a time within the next year.')
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      await requireSame(tx, p, id, b.rev)
      const draft = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (!draft) throw conflict('There is nothing to publish: no changes are waiting.')
      await checkRefs(tx, p.companyId, t.flow, parseDef(t.flow, draft.definition))
      await tx.query(`UPDATE process_version SET publish_at=$3, publish_by=$4, note=$5, publish_problem='' WHERE company_id=$1 AND id=$2`, [p.companyId, draft.id, at, p.userId, b.note])
      await audit(tx, p, 'schedule', 'process_version', draft.id, draft.publish_at ? { publishAt: draft.publish_at.toISOString() } : null,
        { version: draft.version_no, flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, note: b.note, publishAt: at.toISOString() }, req.ip)
      return { ok: true, versionNo: draft.version_no, publishAt: at.toISOString(), when: dubai(at) }
    })
  })

  /** Cancel the set time: the draft stays, to change, publish now or set again. */
  app.delete('/process/templates/:id/schedule', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      await loadTemplate(tx, p.companyId, id, true)
      const draft = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft' AND publish_at IS NOT NULL`, [p.companyId, id])).rows[0]
      if (!draft) throw conflict('No time is set for this setup.')
      await tx.query(`UPDATE process_version SET publish_at=NULL, publish_by=NULL, note='' WHERE company_id=$1 AND id=$2`, [p.companyId, draft.id])
      await audit(tx, p, 'schedule_cancel', 'process_version', draft.id, { version: draft.version_no, publishAt: draft.publish_at!.toISOString() }, { publishAt: null }, req.ip)
      return { ok: true }
    })
  })

  /** What one version set, to compare it with another. The list of versions carries only who and when. */
  app.get('/process/templates/:id/versions/:versionId', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot open Workflow Studio.')
    const { id, versionId } = req.params as { id: string; versionId: string }
    return withCompany(db, p.companyId, async tx => {
      await loadTemplate(tx, p.companyId, id)
      const v = (await tx.query<{ definition: Override }>('SELECT definition FROM process_version WHERE company_id=$1 AND template_id=$2 AND id=$3', [p.companyId, id, versionId])).rows[0]
      if (!v) throw notFound('Version')
      return { id: versionId, definition: v.definition }
    })
  })

  /** One version as a file, to keep or to use in another company or branch. */
  app.get('/process/templates/:id/versions/:versionId/file', async req => {
    const p = me(req)
    requireEdit(p)
    const { id, versionId } = req.params as { id: string; versionId: string }
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id)
      const v = (await tx.query<VerRow>('SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND id=$3', [p.companyId, id, versionId])).rows[0]
      if (!v) throw notFound('Version')
      await audit(tx, p, 'export', 'process_version', v.id, null, { version: v.version_no, flow: t.flow, scope: t.scope_kind }, req.ip)
      return exportVersion(tx, p.companyId, t, v)
    })
  })

  /** Read a workflow file for this setup. It saves nothing: the screen shows it as changes to check, save and publish. */
  app.post('/process/templates/:id/read-file', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ file: z.unknown(), choose: z.record(z.string().max(200), z.string().max(120)).default({}) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => readFile(tx, p.companyId, await loadTemplate(tx, p.companyId, id), b.file, b.choose))
  })

  /** Copy an earlier version into the draft, to look at and publish again. */
  app.post('/process/templates/:id/restore', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ versionId: z.string().min(1), rev: RevZ }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      const v = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND id=$3`, [p.companyId, id, b.versionId])).rows[0]
      if (!v) throw notFound('Version')
      const def = parseDef(t.flow, v.definition)
      const draft = (await tx.query<{ id: string; publish_at: Date | null }>(`SELECT id, publish_at FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (draft?.publish_at) throw conflict(heldBySchedule(draft.publish_at))
      await requireSame(tx, p, id, b.rev)
      if (draft) await tx.query(`UPDATE process_version SET definition=$3, created_by=$4, created_at=now(), publish_problem='' WHERE company_id=$1 AND id=$2`, [p.companyId, draft.id, JSON.stringify(def), p.userId])
      else {
        const next = (await tx.query<{ n: number }>('SELECT COALESCE(max(version_no),0)+1 AS n FROM process_version WHERE company_id=$1 AND template_id=$2', [p.companyId, id])).rows[0]!.n
        await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,$4,'draft',$5,$6)`, [p.companyId, randomUUID(), id, next, JSON.stringify(def), p.userId])
      }
      return { ok: true, fromVersion: v.version_no }
    })
  })

  /** Stop using a branch's or department's own setup: it follows the level above again. Its versions are kept. */
  app.post('/process/templates/:id/retire', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      if (t.scope_kind === 'company') throw conflict('The company setup cannot be removed. Restore version 1 to go back to the default.')
      const live = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='published'`, [p.companyId, id])).rows[0]
      if (!live) throw conflict('This setup is not in use.')
      await tx.query(`UPDATE process_version SET status='retired' WHERE company_id=$1 AND id=$2`, [p.companyId, live.id])
      await audit(tx, p, 'retire', 'process_version', live.id, { version: live.version_no, definition: live.definition }, { flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, inUse: false }, req.ip)
      await startActions(tx, p.companyId, id, [])
      proc.forget(tx, p.companyId)
      return { ok: true }
    })
  })

  /** Phase 4: changes prepared from plain words, for the person to check. Nothing is saved: the answer joins the screen's changes. */
  app.post('/process/templates/:id/suggest', async (req, reply) => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ text: z.string().trim().min(5, 'Say what should happen, in a sentence.').max(2000, 'Keep it under 2,000 characters.'), definition: z.unknown() }).strict().parse(req.body)
    const { t, screen, s, u } = await withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id)
      return { t, screen: parseDef(t.flow, b.definition), s: await aiSettings(tx, p.companyId), u: await monthUsage(tx, p.companyId) }
    })
    if (!s.enabled || !s.apiKeyEnc) throw new HttpError(409, 'AI is not turned on for this company. An administrator can turn it on in Settings › Smart Alerts & AI Ask.', 'ai_off')
    const key = openKey(s.apiKeyEnc)
    if (!key) throw new HttpError(409, 'The saved API key can no longer be read. An administrator needs to enter it again in Settings.', 'ai_key')
    let input = 0, output = 0
    const log = (status: string, error: string | null) => withCompany(db, p.companyId, tx => tx.query('INSERT INTO ai_usage (company_id, user_id, question, status, input_tokens, output_tokens, tools, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [p.companyId, p.userId, `Workflow Studio: ${b.text}`, status, input, output, ['workflow_draft'], error]))
    try {
      const r = await suggest({ withTx: fn => withCompany(db, p.companyId, fn), companyId: p.companyId, t, screen, text: b.text, settings: s, apiKey: key, usedSoFar: u.used, onUsage: (i, o) => { input += i; output += o } })
      await log(r.status === 'capped' || r.status === 'refused' ? r.status : r.status === 'failed' ? 'error' : 'ok', r.status === 'failed' ? `No usable proposal. ${r.cannot.join(' ')}`.trim().slice(0, 1000) : null)
      return r
    } catch (e) {
      const msg = aiErrorText(e)
      await log('error', msg)
      req.log.warn({ err: (e as Error).message }, 'workflow suggestion failed')
      reply.code(502)
      return { error: 'ai_error', message: msg }
    }
  })

  /** The test panel: for a sample document, which steps apply and who would have to approve it. `draft` tries a draft not yet published. */
  app.post('/process/simulate', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot open Workflow Studio.')
    const b = z.object({
      flow: z.enum(FLOWS), branchId: z.string().min(1), department: z.string().max(80).optional(), draftTemplateId: z.string().optional(),
      amount: z.number().min(0).max(1e12).default(0), discountPct: z.number().min(0).max(100).default(0), marginPct: z.number().min(-1000).max(100).nullable().default(null),
      overCreditLimit: z.boolean().default(false), category: z.string().max(80).default(''), serviceOnly: z.boolean().default(false), cashSale: z.boolean().default(false),
      makerId: z.string().max(80).optional(), warehouse: z.string().max(80).optional(), currency: z.string().max(10).optional(), partyId: z.string().max(80).optional(), partyGroup: z.string().max(80).optional(),
      creditDays: z.number().min(0).max(10000).nullable().optional(), newParty: z.boolean().optional(), warrantyCase: z.boolean().optional(),
      billPriceOver: z.number().min(0).max(100000).nullable().optional(), billAhead: z.boolean().optional(), billOffOrder: z.boolean().optional(), budgetUsed: z.number().min(0).max(100000).nullable().optional(),
      leaveDays: z.number().min(0).max(366).nullable().optional(), leaveType: z.string().max(20).optional(), empDepartment: z.string().max(80).optional(),
      /** a new or changed customer, supplier or item */ masterWhat: z.enum(MASTER_WHAT.map(w => w.id) as [string, ...string[]]).optional(), creditLimit: z.number().min(0).max(1e12).nullable().optional(), noCreditLimit: z.boolean().optional(),
      salePrice: z.number().min(0).max(1e12).nullable().optional(), priceChange: z.number().min(0).max(100000).nullable().optional(), /** other documents of the same party in the days a rule looks at */ recentOthers: z.number().min(0).max(1e12).nullable().optional(),
      /** the order of documents to walk through, when the setup allows more than one */ order: z.string().max(40).optional(),
      /** start from a saved document: its own amount, branch, sender and lines are used instead of the values above */ docNo: z.string().trim().max(60).optional(),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await ensureTemplates(tx, p.companyId)
      const saved = b.docNo ? await savedDoc(tx, p, b.flow, b.docNo) : null
      if (saved) { b.branchId = saved.d.branchId; b.makerId = saved.d.createdBy ?? undefined; b.department = undefined }
      proc.forget(tx, p.companyId)
      const ctx = await proc.loadCtx(tx, p.companyId)
      let tpls = ctx.tpls
      if (b.draftTemplateId) {
        const t = await loadTemplate(tx, p.companyId, b.draftTemplateId)
        const d = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, t.id])).rows[0]
        if (d) tpls = [...tpls.filter(x => !(x.flow === t.flow && x.scope === t.scope_kind && x.branchId === t.branch_id && x.department === t.department)),
          { flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, versionId: d.id, versionNo: d.version_no, def: d.definition }]
      }
      const { def, sources } = proc.effective({ ...ctx, tpls }, b.flow, b.branchId, b.department || saved?.department || null)
      const roles = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM role WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const users = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const branches = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const n = await proc.names(tx, p.companyId)
      const at = b.makerId ? { branch_id: b.branchId, requested_by: b.makerId } : undefined
      // a claim or a leave request: the managers are those of the employee it is for
      const about = b.empDepartment ? { userId: null, department: b.empDepartment } : null
      const labels: Record<string, string> = {}
      for (const [table, id] of [['warehouse', b.warehouse], ['party', b.partyId], ['customer_group', b.partyGroup]] as const) if (id) labels[id] = (await tx.query<{ name: string }>(`SELECT name FROM ${table} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]?.name ?? id
      const facts: proc.Facts = saved ? saved.facts : { amount: b.amount, maxDiscountPct: b.discountPct, minMarginPct: b.marginPct, overCreditLimit: b.overCreditLimit, categories: b.category ? [b.category] : [], branchId: b.branchId, serviceOnly: b.serviceOnly, cashSale: b.cashSale, warrantyCase: b.warrantyCase ?? false, labels,
        more: { creditDays: b.creditDays ?? null, newParty: b.newParty ?? false, billPriceOver: b.billPriceOver ?? null, billAhead: b.billAhead ?? false, billOffOrder: b.billOffOrder ?? false, budgetUsed: b.budgetUsed ?? null, leaveDays: b.leaveDays ?? null, leaveType: b.leaveType ? [b.leaveType] : null, masterWhat: b.masterWhat ? [b.masterWhat] : null, creditLimit: b.creditLimit ?? null, noCreditLimit: b.noCreditLimit ?? false, salePrice: b.salePrice ?? null, priceChange: b.priceChange ?? null, empDepartment: b.empDepartment ? [b.empDepartment] : null, warehouse: b.warehouse ? [b.warehouse] : null, currency: [b.currency || 'AED'], party: b.partyId ? [b.partyId] : null, partyGroup: b.partyGroup ? [b.partyGroup] : [],
          department: b.department ? [b.department] : n.users.get(b.makerId ?? '')?.department ? [n.users.get(b.makerId!)!.department] : null, makerRole: b.makerId && n.users.get(b.makerId) ? [n.users.get(b.makerId)!.roleId] : null } }
      if (saved) await proc.addTotals(tx, p.companyId, saved.type, saved.d, def.approvals, facts)
      else facts.recent = () => ({ total: D(b.amount).plus(b.recentOthers ?? 0).toNumber() })
      const holds: { step: string; rule: ApprovalRule | null }[] = []
      const bn = (id: string) => branches.get(id) ?? id, unit = calendarFor(n.calendars, b.branchId) ? 'working h' : 'h'
      const gates = CATALOG[b.flow].steps.filter(s => s.gate).map(s => {
        const g = GATES[s.gate!]
        const rules = def.approvals.filter(r => r.active && r.gate === g.gate)
        let hit = rules.map(r => ({ r, m: proc.ruleHolds(r, facts, id => roles.get(id) ?? bn(id)) })).find(x => x.m.ok)
        const creditOnly = !hit && s.gate === 'sales_order' && def.rules.creditLimit === 'approval' && facts.overCreditLimit
        holds.push({ step: s.id, rule: hit?.r ?? (creditOnly ? proc.creditRule(n) : null) })
        return { step: s.id, label: g.label, needsApproval: !!hit || creditOnly,
          rule: hit ? hit.r.name : creditOnly ? 'Customer over credit limit' : null,
          reasons: hit ? (hit.m.reasons.length ? hit.m.reasons : [isMaster(s.gate!) ? `every new or changed ${s.gate} needs approval` : 'every document needs approval']) : creditOnly ? ['the customer is over their credit limit'] : [],
          levels: hit ? hit.r.levels.map((l, i) => ({ level: i + 1, ...(l.with ? { with: true } : {}), need: l.need, ...(l.min ? { min: l.min } : {}), approvers: proc.levelWho(l, n, at && STAFF_DOCS.includes(s.gate!) ? { ...at, about } : at && WHOLE_COMPANY.includes(s.gate!) ? { ...at, branch_id: '' } : at),
            reminder: l.remindAfterHours ? `after ${l.remindAfterHours} ${unit}${l.remindEveryHours ? `, then every ${l.remindEveryHours} ${unit}` : ''}` : null,
            escalation: l.escalateAfterHours ? `after ${l.escalateAfterHours} ${unit} to ${l.escalateToRole ? roles.get(l.escalateToRole) : users.get(l.escalateToUser ?? '')}` : null })) : creditOnly ? [{ level: 1, need: 'any', approvers: ['Finance'], reminder: null, escalation: null }] : [] }
      })
      const steps = CATALOG[b.flow].steps.map(s => {
        const mode = def.steps[s.id] ?? 'optional'
        const skip = mode === 'mandatory' && !s.locked ? def.skips.filter(k => k.step === s.id).find(k => proc.matches(k.conditions, facts, bn).ok) : undefined
        return { id: s.id, label: s.label, mode, locked: !!s.locked, skipped: !!skip, skipReason: skip ? (skip.name || proc.matches(skip.conditions, facts, bn).reasons.join(', ')) : null }
      })
      const skipped = new Map(steps.filter(s => s.skipped).map(s => [s.id, s.skipReason]))
      const whole = walk({ flow: b.flow, def, facts, n, about, branchId: b.branchId, ...(b.makerId ? { makerId: b.makerId } : {}), ...(b.order ? { order: b.order } : {}), holds, skipped })
      return { walk: whole, doc: saved ? { docNo: saved.d.docNo, doc: GATES[saved.type].doc, party: saved.d.partyName, amount: (saved.type === 'transfer' || saved.type === 'material_request') && !seesStockCost(p) ? null : saved.d.amount, branch: bn(b.branchId), maker: users.get(b.makerId ?? '') ?? null } : null, steps, gates, rules: def.rules, sources: sources.map(s => ({ ...s, label: s.scope === 'company' ? 'Company' : s.scope.startsWith('branch:') ? `Branch ${bn(s.scope.slice(7))}` : `Department ${s.scope.slice(11)}` })) }
    })
  })

  /* ============================== approvals ============================== */
  /** May this user take the gated step on this document themselves? (Only they can send it for approval.) */
  const mayAct = (p: Principal, docType: DocType) =>
    docType === 'quotation' || docType === 'sales_order' ? can(p, 'sales', 'create')
      : docType === 'purchase_order' ? can(p, 'procurement', 'create')
      : docType === 'payroll' ? can(p, 'hr', 'create') && p.branches === 'all'
      : isMaster(docType) ? false // sent by their own save, and again from their own panel
      : docType === 'material_request' ? can(p, 'procurement', 'create') || can(p, 'inventory', 'create')
      : docType === 'sales_return' ? can(p, 'finance', 'create') : docType === 'purchase_return' ? can(p, 'procurement', 'post') : can(p, 'inventory', 'post')

  app.get('/approvals', async req => {
    const p = me(req)
    const q = z.object({ scope: z.enum(['mine', 'sent', 'all']).default('mine') }).parse(req.query)
    return withCompany(db, p.companyId, tx => proc.inbox(tx, p, q.scope))
  })

  /** The live path: where one document stands in its process, for whoever may open that document. It only reads. */
  app.get('/process/progress/:type/:id', async req => {
    const p = me(req)
    const { type, id } = z.object({ type: z.enum(PROGRESS_TYPES), id: z.string().min(1).max(80) }).parse(req.params)
    return withCompany(db, p.companyId, tx => progress(tx, p, type, id))
  })

  /** Where work waits: how long documents wait at each step and approval, for those who may open Workflow Studio. It only reads. */
  app.get('/process/times', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot open Workflow Studio.')
    const q = z.object({ flow: z.enum(FLOWS), branchId: z.string().min(1).max(80).optional(), days: z.coerce.number().int().refine(d => [30, 90, 365].includes(d), 'Choose 30, 90 or 365 days.').default(90), since: z.string().min(1).max(80).optional() }).parse(req.query)
    if (q.branchId && !canBranch(p, q.branchId)) throw forbidden('You do not work in this branch.')
    return withCompany(db, p.companyId, tx => times(tx, p, q))
  })

  /* My Tasks: every approval in one list, those of the setup above and those the modules carry themselves (process/tasks.ts). */
  app.get('/approvals/tasks', async req => {
    const p = me(req)
    const { box } = z.object({ box: z.enum(BOXES).default('mine') }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const rows = await tasks(tx, p, box)
      return { rows, counts: { mine: box === 'mine' ? rows.length : (await tasks(tx, p, 'mine')).length, returned: box === 'returned' ? rows.length : (await tasks(tx, p, 'returned')).length } }
    })
  })
  /* To do (Workflow Studio 3D): what PROfix asked this person to do, and what it did (process/actions.ts). */
  app.get('/approvals/todo', async req => {
    const p = me(req), { box } = z.object({ box: z.enum(['open', 'closed']).default('open') }).parse(req.query)
    return withCompany(db, p.companyId, tx => todos(tx, p, box))
  })
  app.post('/approvals/todo/:id/done', async req => {
    const p = me(req), { note } = z.object({ note: z.string().trim().max(500).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => finish(tx, p, (req.params as { id: string }).id, note, canEdit(p), req.ip))
  })
  app.get('/process/actions', async req => {
    const p = me(req), { flow } = z.object({ flow: z.enum(FLOWS) }).parse(req.query)
    if (!canView(p)) throw forbidden('Your role cannot open Workflow Studio.')
    return withCompany(db, p.companyId, tx => runs(tx, p, flow))
  })
  app.post('/process/actions/:id/retry', async req => {
    const p = me(req)
    requireEdit(p)
    return withCompany(db, p.companyId, tx => retry(tx, p, (req.params as { id: string }).id, req.ip))
  })
  /* Links to outside systems (process/links.ts): only those who may change the setup save, test or remove one. */
  app.put('/process/links', async req => {
    const p = me(req)
    requireEdit(p)
    const b = z.object({ id: z.string().min(1).max(80).optional(), name: z.string().trim().min(2, 'Give the outside system a name.').max(60), /** empty keeps the one saved */ url: z.string().trim().max(1000).default(''),
      details: z.boolean().default(false), active: z.boolean().default(true), newKey: z.boolean().default(false) }).strict().parse(req.body)
    return withCompany(db, p.companyId, tx => saveLink(tx, p, b, req.ip))
  })
  app.delete('/process/links/:id', async req => {
    const p = me(req)
    requireEdit(p)
    return withCompany(db, p.companyId, tx => removeLink(tx, p, (req.params as { id: string }).id, req.ip))
  })
  app.post('/process/links/:id/test', async req => {
    const p = me(req)
    requireEdit(p)
    return testLink(db, p, (req.params as { id: string }).id, req.ip)
  })
  app.get('/approvals/tasks/:type/:id', async req => {
    const p = me(req)
    const { type, id } = z.object({ type: z.enum([...MODULE_TASKS, ...MASTERS]), id: z.string().min(1).max(80) }).parse(req.params)
    return withCompany(db, p.companyId, tx => isMaster(type) ? masterTask(tx, p, type, id) : taskDetail(tx, p, type, id))
  })

  /* What waits for approval on one customer, supplier or item, for its own panel (process/masters.ts); null when nothing does. */
  const MasterZ = z.object({ kind: z.enum(MASTERS), key: z.string().min(1).max(80) })
  app.get('/master-approvals/:kind/:key', async req => {
    const p = me(req), { kind, key } = MasterZ.parse(req.params)
    return { change: await withCompany(db, p.companyId, tx => changeOn(tx, p, kind, key)) }
  })
  app.post('/master-approvals/:kind/:key/:act', async req => {
    const p = me(req), { kind, key, act } = MasterZ.extend({ act: z.enum(['send', 'use', 'drop']) }).parse(req.params)
    return withCompany(db, p.companyId, tx => changeAct(tx, p, kind, key, act, req.ip))
  })

  app.post('/approvals', async req => {
    const p = me(req)
    const b = z.object({ docType: z.enum(DOC_TYPES as [DocType, ...DocType[]]), docId: z.string().min(1), note: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, tx => proc.submit(tx, p, b.docType, b.docId, mayAct(p, b.docType), b.note, req.ip))
  })

  /**
   * Approve many at once. Each document is checked and decided on its own, under its own lock, exactly as if it were the only
   * one: one that has changed, was decided by someone else or is not allowed here does not stop the others.
   */
  app.post('/approvals/approve-many', async req => {
    const p = me(req)
    const { ids } = z.object({ ids: z.array(z.string().min(1).max(80)).min(1, 'Choose at least one document.').max(50, 'Choose at most 50 documents at a time.') }).parse(req.body)
    const results: { id: string; docNo: string | null; ok: boolean; status: string | null; waitingFor: string | null; next: string | null; problem: string | null }[] = []
    for (const id of new Set(ids)) {
      try {
        const r = await withCompany(db, p.companyId, tx => proc.approveOneOfMany(tx, p, id, req.ip))
        results.push({ id, docNo: r.docNo, ok: !r.changed, status: r.status, waitingFor: r.waitingFor ?? null, next: r.next ?? null, problem: r.changed ?? null })
      } catch (e) {
        if (!(e instanceof HttpError)) req.log.error(e)
        results.push({ id, docNo: null, ok: false, status: null, waitingFor: null, next: null, problem: e instanceof HttpError ? e.message : 'It could not be approved. Try it on its own.' })
      }
    }
    return { approved: results.filter(r => r.ok).length, results }
  })

  for (const [path, decision] of [['approve', 'approved'], ['reject', 'rejected'], ['send-back', 'sent_back']] as const) {
    app.post(`/approvals/:id/${path}`, async req => {
      const p = me(req)
      const id = (req.params as { id: string }).id
      const b = z.object({ reason: z.string().trim().max(500).default('') }).parse(req.body ?? {})
      const r = await withCompany(db, p.companyId, tx => proc.decide(tx, p, id, decision, b.reason, req.ip))
      if (r.changed) throw conflict(r.changed)
      return r
    })
  }
  app.post('/approvals/:id/withdraw', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, tx => proc.withdraw(tx, p, (req.params as { id: string }).id, req.ip))
  })
  app.post('/approvals/:id/reassign', async req => {
    const p = me(req)
    const b = z.object({ userId: z.string().min(1, 'Choose who should approve it.'), reason: z.string().trim().min(3, 'Say why it is moved.').max(300), level: z.number().int().min(1).max(5).optional() }).parse(req.body)
    return withCompany(db, p.companyId, tx => proc.reassign(tx, p, (req.params as { id: string }).id, b.userId, b.reason, req.ip, b.level))
  })

  /* ---- delegation: who decides for me while I am away ---- */
  app.get('/approvals/delegates', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const all = canEdit(p)
      const rows = (await tx.query(
        `SELECT d.id, d.user_id AS "userId", u.name AS "userName", d.delegate_id AS "delegateId", g.name AS "delegateName", to_char(d.from_date,'YYYY-MM-DD') AS "from", to_char(d.to_date,'YYYY-MM-DD') AS "to", d.note, d.active,
                (d.active AND d.from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date AND d.to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date) AS "inForce"
           FROM approval_delegate d JOIN app_user u ON u.company_id=d.company_id AND u.id=d.user_id JOIN app_user g ON g.company_id=d.company_id AND g.id=d.delegate_id
          WHERE d.company_id=$1 AND ($2 OR d.user_id=$3 OR d.delegate_id=$3) ORDER BY d.active DESC, d.from_date DESC`, [p.companyId, all, p.userId])).rows
      const users = (await tx.query('SELECT id, name, role_id AS "roleId" FROM app_user WHERE company_id=$1 AND active ORDER BY name', [p.companyId])).rows
      return { rows, users, canSetForOthers: all, me: p.userId }
    })
  })
  app.post('/approvals/delegates', async req => {
    const p = me(req)
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
    const b = z.object({ userId: z.string().min(1).optional(), delegateId: z.string().min(1, 'Choose who decides for you.'), from: date, to: date, note: z.string().trim().max(200).default('') }).parse(req.body)
    const userId = b.userId ?? p.userId
    if (userId !== p.userId && !canEdit(p)) throw forbidden('Only an administrator can set a delegate for someone else.')
    if (userId === b.delegateId) throw badRequest('Choose someone else as the delegate.')
    if (b.to < b.from) throw badRequest('The last day is before the first day.')
    return withCompany(db, p.companyId, async tx => {
      const ok = (await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND id = ANY($2) AND active', [p.companyId, [userId, b.delegateId]])).rows
      if (ok.length < 2) throw notFound('User')
      const clash = await tx.query(`SELECT 1 FROM approval_delegate WHERE company_id=$1 AND user_id=$2 AND active AND from_date <= $4 AND to_date >= $3`, [p.companyId, userId, b.from, b.to])
      if (clash.rowCount) throw conflict('There is already a delegate for these dates. End that one first.')
      const id = randomUUID()
      await tx.query('INSERT INTO approval_delegate (company_id, id, user_id, delegate_id, from_date, to_date, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [p.companyId, id, userId, b.delegateId, b.from, b.to, b.note, p.userId])
      await audit(tx, p, 'create', 'approval_delegate', id, null, { userId, delegateId: b.delegateId, from: b.from, to: b.to, note: b.note }, req.ip)
      return { id }
    })
  })
  app.post('/approvals/delegates/:id/end', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const d = (await tx.query<{ user_id: string; active: boolean }>('SELECT user_id, active FROM approval_delegate WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!d || (d.user_id !== p.userId && !canEdit(p))) throw notFound('Delegation')
      if (!d.active) throw conflict('This delegation has already ended.')
      await tx.query('UPDATE approval_delegate SET active=false WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'end', 'approval_delegate', id, { active: true }, { active: false }, req.ip)
      return { ok: true }
    })
  })

  /* ============================== notifications ============================== */
  app.get('/notifications', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query(
        // ordered by the numeric column: a bare "id" is the text sent back, which puts 97 before 107 and hides the newest (PFQA-001)
        `SELECT id::text, event, doc_type AS "docType", doc_id AS "docId", doc_no AS "docNo", title, body, read_at IS NOT NULL AS read, created_at AS at
           FROM notification WHERE company_id=$1 AND user_id=$2 ORDER BY notification.id DESC LIMIT 50`, [p.companyId, p.userId])).rows
      const unread = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM notification WHERE company_id=$1 AND user_id=$2 AND read_at IS NULL', [p.companyId, p.userId])).rows[0]!.n
      return { unread, rows }
    })
  })
  app.post('/notifications/read', async req => {
    const p = me(req)
    const b = z.object({ ids: z.array(z.string().regex(/^\d+$/)).max(200).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      await tx.query(`UPDATE notification SET read_at=now() WHERE company_id=$1 AND user_id=$2 AND read_at IS NULL AND ($3::bigint[] IS NULL OR id = ANY($3))`, [p.companyId, p.userId, b.ids ?? null])
      return { ok: true }
    })
  })
  /** The approval and step emails (administrators): sent, waiting or refused, and why. */
  app.get('/notifications/outbox', async req => {
    const p = me(req)
    if (!canEdit(p)) throw forbidden()
    return withCompany(db, p.companyId, async tx => ({
      mailService: mailReady(await mailSettings(tx, p.companyId)),
      rows: (await tx.query(`SELECT id::text, to_address AS "to", subject, status, attempts, last_error AS error, created_at AS at, sent_at AS "sentAt" FROM notification_outbox WHERE company_id=$1 ORDER BY notification_outbox.id DESC LIMIT 100`, [p.companyId])).rows,
    }))
  })
  app.post('/notifications/outbox/:id/retry', async req => {
    const p = me(req)
    if (!canEdit(p)) throw forbidden()
    const id = z.string().regex(/^\d{1,18}$/).parse((req.params as { id: string }).id)
    return withCompany(db, p.companyId, async tx => {
      if (!mailReady(await mailSettings(tx, p.companyId))) throw conflict('Email sending is off. Set it up in Settings › Email Sending first.')
      // counted as tried, so the one-day limit does not drop an email someone asked for
      const r = await tx.query(`UPDATE notification_outbox SET status='queued', attempts=1, next_try_at=now() WHERE company_id=$1 AND id=$2 AND status='failed'`, [p.companyId, id])
      if (!r.rowCount) throw conflict('Only an email that failed can be sent again.')
      return { ok: true }
    })
  })
  void canBranch
}
