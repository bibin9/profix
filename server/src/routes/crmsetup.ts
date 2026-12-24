import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, canBranch, conflict, forbidden, notFound, permsCan, type Perms, type Principal } from '../access.js'
import { crmLimits, outcomesOf, ownersAllowed, stagesOf, type Outcome, type CrmTable, type Stage } from '../crmAccess.js'
import { me } from '../app.js'
import { PRIORITIES, ticketSetup } from '../tickets.js'
import { suggestionsOn } from '../crmSuggest.js'

/* CRM Settings (CRM BRD, stage 0): the company's own deal stages, its sales teams, and matching the owner names typed
   before owners were users. Every CRM screen reads GET /crm-setup; changing it needs CRM post and export (a sales manager). */
const view = (p: Principal) => { if (!can(p, 'crm', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see CRM records.') }
const mayEdit = (p: Principal) => can(p, 'crm', 'post') && can(p, 'crm', 'export')
const manage = (p: Principal) => { if (!mayEdit(p)) throw forbidden('Only a sales manager can change the CRM settings.') }
const TABLES: [CrmTable, string][] = [['crm_lead', 'leads'], ['deal', 'deals'], ['crm_activity', 'activities'], ['enquiry', 'enquiries']]
/** What a new stage is stored under: its first name, kept when it is renamed later. */
const keyFor = (label: string, taken: Set<string>) => {
  let k = label, n = 1
  while (taken.has(k.toLowerCase())) k = `${label.slice(0, 36)} ${++n}`
  taken.add(k.toLowerCase())
  return k
}

const TeamIn = z.object({ name: z.string().trim().min(1, 'Name the team.').max(80), managerId: z.string().min(1, 'Choose the team\'s manager.'), members: z.array(z.string()).max(200).default([]), active: z.boolean().default(true) })

export async function crmSetupRoutes(app: FastifyInstance) {
  const db = app.db

  const teamsOf = async (tx: Tx, companyId: string) => (await tx.query<{ id: string; name: string; managerId: string; active: boolean; members: string[]; version: number }>(
    `SELECT t.id, t.name, t.manager_id AS "managerId", t.active, t.version,
            COALESCE((SELECT array_agg(m.user_id ORDER BY m.user_id) FROM crm_team_member m WHERE m.company_id=t.company_id AND m.team_id=t.id), '{}') AS members
       FROM crm_team t WHERE t.company_id=$1 ORDER BY lower(t.name)`, [companyId])).rows

  app.get('/crm-setup', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const stages = await stagesOf(tx, p.companyId), allowed = await ownersAllowed(tx, p)
      // who a record may be given to: users whose role works in the CRM or in sales, and outside salesmen
      const users = (await tx.query<{ id: string; name: string; agent: boolean; perms: Perms; all_branches: boolean; branches: string[] }>(
        `SELECT u.id, u.name, u.agent, r.perms, u.all_branches, COALESCE((SELECT array_agg(b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id), '{}') AS branches
           FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.active ORDER BY u.name`, [p.companyId])).rows
      const people = users.filter(u => u.agent || permsCan(u.perms, 'crm', 'create') || permsCan(u.perms, 'sales', 'create'))
        .filter(u => (allowed ? allowed.includes(u.id) : u.id === p.userId || u.agent || p.branches === 'all' || u.all_branches || u.branches.some(b => canBranch(p, b))))
        .map(u => ({ id: u.id, name: u.name }))
      // who may work on a deal beside its owner: anyone who works in the CRM or in sales, also in another team or branch
      const colleagues = users.filter(u => u.agent || permsCan(u.perms, 'crm', 'view') || permsCan(u.perms, 'sales', 'view')).map(u => ({ id: u.id, name: u.name }))
      return { stages, teams: mayEdit(p) ? await teamsOf(tx, p.companyId) : [], people, colleagues, ...await crmLimits(tx, p.companyId), outcomes: await outcomesOf(tx, p.companyId), tickets: await ticketSetup(tx, p.companyId), suggestions: await suggestionsOn(tx, p.companyId),
        ticketTeams: (await tx.query('SELECT id, name FROM crm_team WHERE company_id=$1 AND active ORDER BY lower(name)', [p.companyId])).rows, scope: p.crmScope ?? 'all', canEdit: mayEdit(p) }
    })
  })

  /** The whole list of open stages, in order. A stage deals are in cannot be taken out of use, nor can the last one. */
  app.put('/crm-setup/stages', async req => {
    const p = me(req); manage(p)
    const b = z.object({ stages: z.array(z.object({ key: z.string().trim().max(40).default(''), label: z.string().trim().min(1, 'Name every stage.').max(40, 'A stage name can be up to 40 letters.'),
      probability: z.number().int('The chance of winning is a whole number.').min(0, 'The chance of winning is between 0 and 100%.').max(100, 'The chance of winning is between 0 and 100%.'),
      committed: z.boolean().default(false), active: z.boolean().default(true) })).min(1).max(20, 'A pipeline can have up to 20 stages.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`crm_stage:${p.companyId}`])
      const before = await stagesOf(tx, p.companyId), known = new Map(before.map(s => [s.key, s]))
      const labels = b.stages.map(s => s.label.toLowerCase())
      const twice = b.stages.find((s, i) => labels.indexOf(s.label.toLowerCase()) !== i)
      if (twice) throw badRequest(`There are two stages called ${twice.label}. Give each its own name.`)
      if (labels.some(l => l === 'won' || l === 'lost')) throw badRequest('Won and Lost are always there. Name the open stages only.')
      if (!b.stages.some(s => s.active)) throw badRequest('Keep at least one open stage in use.')
      const taken = new Set(['won', 'lost', ...before.map(s => s.key.toLowerCase())]), seen = new Set<string>()
      const next: Stage[] = b.stages.map(s => {
        if (s.key && !known.has(s.key)) throw conflict('Someone else changed the stages. Reload and try again.')
        if (s.key && seen.has(s.key)) throw badRequest('A stage is listed twice.')
        const key = s.key || keyFor(s.label, taken); seen.add(key)
        return { key, label: s.label, probability: s.probability, committed: s.committed, active: s.active }
      })
      const left = before.find(s => !seen.has(s.key))
      if (left) throw conflict(`${left.label} is missing from the list. Switch it off instead of removing it.`)
      for (const s of next.filter(x => !x.active && known.get(x.key)?.active)) {
        const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM deal WHERE company_id=$1 AND stage=$2', [p.companyId, s.key])).rows[0]!.n
        if (n) throw conflict(`${n} deal${n === 1 ? ' is' : 's are'} in ${s.label}. Move ${n === 1 ? 'it' : 'them'} to another stage first.`)
      }
      for (const [i, s] of next.entries()) await tx.query(`INSERT INTO crm_stage (company_id, key, label, probability, position, committed, active) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (company_id, key) DO UPDATE SET label=$3, probability=$4, position=$5, committed=$6, active=$7`, [p.companyId, s.key, s.label, s.probability, i + 1, s.committed, s.active])
      await audit(tx, p, 'update', 'crm_stages', p.companyId, { stages: before }, { stages: next }, req.ip)
      return { stages: await stagesOf(tx, p.companyId) }
    })
  })

  /** The company's limits: after how many quiet days an open deal is inactive, and how long after its date an open activity is
   *  reported to the team's manager (0: never). One left out stays. */
  app.put('/crm-setup/limits', async req => {
    const p = me(req); manage(p)
    const b = z.object({ inactiveDays: z.number().int('Enter whole days.').min(1, 'Enter 1 to 365 days.').max(365, 'Enter 1 to 365 days.').optional(),
      escalateDays: z.number().int('Enter whole days.').min(0, 'Enter 0 to 90 days.').max(90, 'Enter 0 to 90 days.').optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await crmLimits(tx, p.companyId), next = { ...before, ...b }
      await tx.query('INSERT INTO crm_setting (company_id, inactive_days, escalate_days) VALUES ($1,$2,$3) ON CONFLICT (company_id) DO UPDATE SET inactive_days=$2, escalate_days=$3', [p.companyId, next.inactiveDays, next.escalateDays])
      await audit(tx, p, 'update', 'crm_limits', p.companyId, before, b, req.ip)
      return crmLimits(tx, p.companyId)
    })
  })

  /** The whole list of what may come of an activity, in order, with the follow-up each one books. */
  app.put('/crm-setup/outcomes', async req => {
    const p = me(req); manage(p)
    const b = z.object({ outcomes: z.array(z.object({ id: z.string().trim().max(60).default(''), label: z.string().trim().min(1, 'Name every outcome.').max(60, 'An outcome can be up to 60 letters.'),
      next: z.enum(['Task', 'Call', 'Meeting', 'Visit', 'Email']).nullable(), days: z.number().int('Enter whole days.').min(0, 'Enter 0 to 365 days.').max(365, 'Enter 0 to 365 days.').default(0),
      subject: z.string().trim().max(200).default(''), active: z.boolean().default(true) })).max(30, 'Keep up to 30 outcomes.') }).parse(req.body)
    const labels = b.outcomes.map(o => o.label.toLowerCase()), twice = b.outcomes.find((o, i) => labels.indexOf(o.label.toLowerCase()) !== i)
    if (twice) throw badRequest(`There are two outcomes called ${twice.label}. Give each its own name.`)
    const bare = b.outcomes.find(o => o.next && !o.subject)
    if (bare) throw badRequest(`Say what the follow-up of ${bare.label} is about.`)
    return withCompany(db, p.companyId, async tx => {
      const before = await outcomesOf(tx, p.companyId), ids = new Set<string>()
      const next: Outcome[] = b.outcomes.map(o => { const id = o.id && !ids.has(o.id) ? o.id : randomUUID(); ids.add(id); return { ...o, id, ...(o.next ? {} : { days: 0, subject: '' }) } })
      await tx.query('INSERT INTO crm_setting (company_id, outcomes) VALUES ($1,$2) ON CONFLICT (company_id) DO UPDATE SET outcomes=$2', [p.companyId, JSON.stringify(next)])
      await audit(tx, p, 'update', 'crm_outcomes', p.companyId, { outcomes: before }, { outcomes: next }, req.ip)
      return { outcomes: await outcomesOf(tx, p.companyId) }
    })
  })

  /** CRM stage 4: suggestions with their reasons, off until a sales manager switches them on. */
  app.put('/crm-setup/suggestions', async req => {
    const p = me(req); manage(p)
    const b = z.object({ on: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await suggestionsOn(tx, p.companyId)
      await tx.query('INSERT INTO crm_setting (company_id, suggestions) VALUES ($1,$2) ON CONFLICT (company_id) DO UPDATE SET suggestions=$2', [p.companyId, b.on])
      await audit(tx, p, 'update', 'crm_suggestions', p.companyId, { on: before }, b, req.ip)
      return { suggestions: b.on }
    })
  })

  /** CRM stage 3c: the categories of complaints with the team each goes to, the hours to resolve by priority, and when the manager is told. */
  app.put('/crm-setup/tickets', async req => {
    const p = me(req); manage(p)
    const Hours = z.number().int('Enter whole hours.').min(1, 'Enter 1 to 2,000 hours.').max(2000, 'Enter 1 to 2,000 hours.')
    const b = z.object({ categories: z.array(z.object({ id: z.string().trim().max(60).default(''), label: z.string().trim().min(1, 'Name every category.').max(60, 'A category can be up to 60 letters.'), teamId: z.string().nullable().default(null), active: z.boolean().default(true) })).min(1).max(40, 'Keep up to 40 categories.'),
      hours: z.object({ Urgent: Hours, High: Hours, Medium: Hours, Low: Hours }), escalateHours: z.number().int('Enter whole hours.').min(0, 'Enter 0 to 720 hours.').max(720, 'Enter 0 to 720 hours.').nullable() }).parse(req.body)
    const labels = b.categories.map(c => c.label.toLowerCase()), twice = b.categories.find((c, i) => labels.indexOf(c.label.toLowerCase()) !== i)
    if (twice) throw badRequest(`There are two categories called ${twice.label}. Give each its own name.`)
    if (!b.categories.some(c => c.active)) throw badRequest('Keep at least one category in use.')
    if (PRIORITIES.some((x, i) => i && b.hours[x] < b.hours[PRIORITIES[i - 1]!])) throw badRequest('A more urgent complaint cannot have more time than a less urgent one.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`crm_tickets:${p.companyId}`])
      const teams = new Set((await teamsOf(tx, p.companyId)).filter(t => t.active).map(t => t.id)), before = await ticketSetup(tx, p.companyId), known = new Map(before.categories.map(c => [c.id, c])), ids = new Set<string>()
      if (b.categories.some(c => c.teamId && !teams.has(c.teamId) && known.get(c.id)?.teamId !== c.teamId)) throw badRequest('Choose one of the sales teams in use.')
      const categories = b.categories.map(c => { const id = c.id && !ids.has(c.id) ? c.id : randomUUID(); ids.add(id); return { ...c, id } })
      const left = before.categories.find(c => !ids.has(c.id))
      if (left && (await tx.query('SELECT 1 FROM crm_ticket WHERE company_id=$1 AND category=$2 LIMIT 1', [p.companyId, left.id])).rowCount) throw conflict(`${left.label} has complaints. Switch it off instead of removing it.`)
      await tx.query('INSERT INTO crm_setting (company_id, ticket_categories, ticket_hours, ticket_escalate_hours) VALUES ($1,$2,$3,$4) ON CONFLICT (company_id) DO UPDATE SET ticket_categories=$2, ticket_hours=$3, ticket_escalate_hours=$4', [p.companyId, JSON.stringify(categories), JSON.stringify(b.hours), b.escalateHours])
      const next = await ticketSetup(tx, p.companyId)
      await audit(tx, p, 'update', 'crm_tickets', p.companyId, before, next, req.ip)
      return next
    })
  })

  const saveTeam = async (tx: Tx, p: Principal, id: string, b: z.infer<typeof TeamIn>) => {
    const users = [...new Set([b.managerId, ...b.members])]
    const found = (await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND active AND id = ANY($2)', [p.companyId, users])).rows.length
    if (found !== users.length) throw badRequest('Choose the manager and the members from the active users.')
    if ((await tx.query('SELECT 1 FROM crm_team WHERE company_id=$1 AND lower(name)=lower($2) AND id<>$3', [p.companyId, b.name, id])).rowCount) throw conflict(`There is already a team called ${b.name}.`)
    await tx.query(`INSERT INTO crm_team (company_id, id, name, manager_id, active, created_by) VALUES ($1,$2,$3,$4,$5,$6)
                    ON CONFLICT (company_id, id) DO UPDATE SET name=$3, manager_id=$4, active=$5, version=crm_team.version+1`, [p.companyId, id, b.name, b.managerId, b.active, p.userId])
    await tx.query('DELETE FROM crm_team_member WHERE company_id=$1 AND team_id=$2', [p.companyId, id])
    for (const u of new Set(b.members.filter(m => m !== b.managerId))) await tx.query('INSERT INTO crm_team_member (company_id, team_id, user_id) VALUES ($1,$2,$3)', [p.companyId, id, u])
    return (await teamsOf(tx, p.companyId)).find(t => t.id === id)
  }
  app.post('/crm-setup/teams', async req => {
    const p = me(req); manage(p)
    const b = TeamIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const id = randomUUID(), t = await saveTeam(tx, p, id, b)
      await audit(tx, p, 'create', 'crm_team', id, null, b, req.ip)
      return t
    })
  })
  app.put('/crm-setup/teams/:id', async req => {
    const p = me(req); manage(p)
    const { id } = req.params as { id: string }
    const b = TeamIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await teamsOf(tx, p.companyId)).find(t => t.id === id)
      if (!before) throw notFound('Team')
      const t = await saveTeam(tx, p, id, b)
      await audit(tx, p, 'update', 'crm_team', id, before, b, req.ip)
      return t
    })
  })

  /** Owner names no user could be told for, with how many records carry each. */
  app.get('/crm-setup/unmatched', async req => {
    const p = me(req); manage(p)
    if (p.branches !== 'all' || p.crmScope) return []
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT owner, ${TABLES.map(([, l]) => `sum(CASE WHEN t='${l}' THEN n ELSE 0 END)::int AS ${l}`).join(', ')}
         FROM (${TABLES.map(([t, l]) => `SELECT '${l}' AS t, owner, count(*) AS n FROM ${t} WHERE company_id=$1 AND owner_id IS NULL AND btrim(owner) NOT IN ('','Unassigned') GROUP BY owner`).join(' UNION ALL ')}) x
        GROUP BY owner ORDER BY lower(owner)`, [p.companyId])).rows)
  })
  /** Give every record that carries a typed name to a user. The name is kept with the record. */
  app.post('/crm-setup/match-owner', async req => {
    const p = me(req); manage(p)
    if (p.branches !== 'all' || p.crmScope) throw forbidden('Matching owners changes the records of every branch, so it needs a role that sees them all.')
    const b = z.object({ owner: z.string().min(1), userId: z.string().min(1, 'Choose the user.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const u = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.userId])).rows[0]
      if (!u) throw badRequest('Choose the owner from the list of users.')
      let n = 0
      for (const [t] of TABLES) n += (await tx.query(`UPDATE ${t} SET owner_id=$3, owner=$4, owner_before=COALESCE(owner_before, owner) WHERE company_id=$1 AND owner=$2 AND owner_id IS NULL`, [p.companyId, b.owner, b.userId, u.name.slice(0, 80)])).rowCount ?? 0
      if (!n) throw conflict('Those records already have an owner. Reload and try again.')
      await audit(tx, p, 'match_owner', 'crm_owner', b.userId, { owner: b.owner }, { owner: u.name, records: n }, req.ip)
      return { records: n }
    })
  })
}
